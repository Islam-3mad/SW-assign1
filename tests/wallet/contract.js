'use strict';

// Shared contract tests for WalletService. They run against every store
// implementation (MemoryStore always, PgStore when DATABASE_URL is set), so the
// two stores are proven to behave the same.
//
// `createEnv()` must return:
//   { store, service, payLinkWalletId, systemActorId, newWallet(), serviceFor(store), close() }

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { money } = require('../../src/wallet');

const uuid = () => crypto.randomUUID();

async function assertCode(promise, code) {
  await assert.rejects(promise, (err) => {
    assert.equal(err.code, code, `expected ${code} but got ${err.code || err.message}`);
    return true;
  });
}

async function funded(env, amount) {
  const walletId = await env.newWallet();
  if (amount) {
    await env.service.topUp({
      walletId, amount, reference: `fund-${uuid()}`, method: 'test', actorId: env.systemActorId
    });
  }
  return walletId;
}

async function bal(env, walletId) {
  const b = await env.service.getBalance(walletId);
  return `${b.available}/${b.held}`;
}

async function allEntries(env, walletId) {
  const out = [];
  let offset = 0;
  for (;;) {
    const page = await env.service.getHistory(walletId, { limit: 200, offset });
    out.push(...page.entries);
    offset += page.entries.length;
    if (offset >= page.total || page.entries.length === 0) {
      return out;
    }
  }
}

function defineWalletServiceContract(label, createEnv) {
  describe(`WalletService contract [${label}]`, () => {
    let env;
    beforeEach(async () => {
      env = await createEnv();
    });
    afterEach(async () => {
      await env.close();
    });

    describe('wallets', () => {
      it('creates one empty EGP wallet per user and is idempotent (US-01)', async () => {
        const w = await env.newWallet();
        assert.equal(await bal(env, w), '0.00/0.00');
        const info = await env.service.getBalance(w);
        assert.equal(info.currency, 'EGP');
        const wallet = await env.store.getWalletById(w);
        const again = await env.service.createWallet({ userId: wallet.userId });
        assert.equal(again.id, w);
      });

      it('rejects bad ids, unknown wallets and bad currency', async () => {
        await assertCode(env.service.getBalance('nope'), 'INVALID_ID');
        await assertCode(env.service.getBalance(uuid()), 'WALLET_NOT_FOUND');
        await assertCode(env.service.getHistory(uuid()), 'WALLET_NOT_FOUND');
        await assertCode(env.service.createWallet({ userId: uuid(), currency: 'egp' }), 'INVALID_CURRENCY');
        assert.equal(await env.service.getWalletByUserId(uuid()), null);
      });
    });

    describe('top-up (US-05)', () => {
      it('increases the available balance by exactly the amount', async () => {
        const w = await funded(env, '500.00');
        assert.equal(await bal(env, w), '500.00/0.00');
        const hist = await env.service.getHistory(w);
        assert.equal(hist.entries[0].type, 'TOPUP');
        assert.equal(hist.entries[0].amount, '500.00');
      });

      it('credits a repeated reference only once and reports duplicate', async () => {
        const w = await env.newWallet();
        const args = { walletId: w, amount: '100.00', reference: 'ref-1', method: 'card' };
        const first = await env.service.topUp(args);
        const second = await env.service.topUp(args);
        assert.equal(first.duplicate, false);
        assert.equal(second.duplicate, true);
        assert.equal(second.topUp.id, first.topUp.id);
        assert.equal(await bal(env, w), '100.00/0.00');
      });

      it('rejects the same reference with a different amount', async () => {
        const w = await env.newWallet();
        await env.service.topUp({ walletId: w, amount: '100.00', reference: 'ref-2' });
        await assertCode(
          env.service.topUp({ walletId: w, amount: '200.00', reference: 'ref-2' }),
          'DUPLICATE_REFERENCE_CONFLICT');
        assert.equal(await bal(env, w), '100.00/0.00');
      });

      it('rejects invalid amounts and references without touching the ledger', async () => {
        const w = await env.newWallet();
        for (const amount of ['0', '0.00', '-5', '10.001', 'abc', '1e3', '', null, NaN, 0.1 + 0.2]) {
          await assertCode(env.service.topUp({ walletId: w, amount, reference: 'r' }), 'INVALID_AMOUNT');
        }
        for (const reference of ['', 'has space', 'x'.repeat(101), null, undefined]) {
          await assertCode(env.service.topUp({ walletId: w, amount: '1.00', reference }), 'INVALID_REFERENCE');
        }
        assert.equal((await env.service.getHistory(w)).total, 0);
      });

      it('credits once under 10 concurrent requests with the same reference', async () => {
        const w = await env.newWallet();
        const results = await Promise.all(Array.from({ length: 10 }, () =>
          env.service.topUp({ walletId: w, amount: '100.00', reference: 'same-ref' })));
        assert.equal(results.filter((r) => !r.duplicate).length, 1);
        assert.equal(await bal(env, w), '100.00/0.00');
      });
    });

    describe('hold (US-15, US-04)', () => {
      it('moves the total from available to held', async () => {
        const w = await funded(env, '400.00');
        const res = await env.service.hold({ walletId: w, paymentId: uuid(), amount: '352.50' });
        assert.equal(res.status, 'HELD');
        assert.equal(res.alreadyProcessed, false);
        assert.equal(await bal(env, w), '47.50/352.50');
        const types = (await allEntries(env, w)).map((e) => `${e.type}:${e.bucket}:${e.amount}`);
        assert.ok(types.includes('HOLD:AVAILABLE:-352.50'));
        assert.ok(types.includes('HOLD:HELD:352.50'));
      });

      it('rejects insufficient funds and leaves balance and ledger untouched', async () => {
        const w = await funded(env, '100.00');
        await assertCode(env.service.hold({ walletId: w, paymentId: uuid(), amount: '352.50' }), 'INSUFFICIENT_FUNDS');
        assert.equal(await bal(env, w), '100.00/0.00');
        assert.equal((await env.service.getHistory(w)).total, 1);
      });

      it('allows holding exactly the available balance', async () => {
        const w = await funded(env, '352.50');
        await env.service.hold({ walletId: w, paymentId: uuid(), amount: '352.50' });
        assert.equal(await bal(env, w), '0.00/352.50');
      });

      it('is idempotent per payment (US-16): second hold changes nothing', async () => {
        const w = await funded(env, '400.00');
        const paymentId = uuid();
        await env.service.hold({ walletId: w, paymentId, amount: '100.00' });
        const again = await env.service.hold({ walletId: w, paymentId, amount: '100.00' });
        assert.equal(again.alreadyProcessed, true);
        assert.equal(await bal(env, w), '300.00/100.00');
        assert.equal((await env.service.getHistory(w)).total, 3);
      });

      it('rejects a second hold for the same payment with a different amount', async () => {
        const w = await funded(env, '400.00');
        const paymentId = uuid();
        await env.service.hold({ walletId: w, paymentId, amount: '100.00' });
        await assertCode(env.service.hold({ walletId: w, paymentId, amount: '150.00' }), 'HOLD_CONFLICT');
        assert.equal(await bal(env, w), '300.00/100.00');
      });

      it('validates its inputs', async () => {
        const w = await funded(env, '100.00');
        await assertCode(env.service.hold({ walletId: uuid(), paymentId: uuid(), amount: '1.00' }), 'WALLET_NOT_FOUND');
        await assertCode(env.service.hold({ walletId: w, paymentId: 'x', amount: '1.00' }), 'INVALID_ID');
        await assertCode(env.service.hold({ walletId: w, paymentId: uuid(), amount: '0.00' }), 'INVALID_AMOUNT');
        await assertCode(env.service.hold({ walletId: w, paymentId: uuid(), amount: '1.005' }), 'INVALID_AMOUNT');
      });

      it('uses exact decimal arithmetic (0.10 + 0.20 = 0.30)', async () => {
        const w = await funded(env, '0.30');
        await env.service.hold({ walletId: w, paymentId: uuid(), amount: '0.10' });
        await env.service.hold({ walletId: w, paymentId: uuid(), amount: '0.20' });
        assert.equal(await bal(env, w), '0.00/0.30');
      });
    });

    describe('capture (US-15, US-29, US-14)', () => {
      it('turns the hold into a final charge and credits the fee to PayLink', async () => {
        const w = await funded(env, '400.00');
        const paymentId = uuid();
        await env.service.hold({ walletId: w, paymentId, amount: '352.50' });
        const res = await env.service.capture({ walletId: w, paymentId, feeAmount: '2.50' });
        assert.equal(res.status, 'CAPTURED');
        assert.equal(await bal(env, w), '47.50/0.00');
        assert.equal(await bal(env, env.payLinkWalletId), '2.50/0.00');
        const charge = (await allEntries(env, w)).find((e) => e.type === 'CHARGE');
        assert.equal(charge.amount, '-352.50');
        assert.equal(charge.bucket, 'HELD');
        assert.equal(charge.paymentId, paymentId);
      });

      it('pays the agent 40% commission out of the fee (US-29)', async () => {
        const w = await funded(env, '400.00');
        const agent = await env.newWallet();
        const paymentId = uuid();
        await env.service.hold({ walletId: w, paymentId, amount: '352.50' });
        await env.service.capture({
          walletId: w, paymentId, feeAmount: '2.50', commissionAmount: '1.00', agentWalletId: agent
        });
        assert.equal(await bal(env, w), '47.50/0.00');
        assert.equal(await bal(env, agent), '1.00/0.00');
        assert.equal(await bal(env, env.payLinkWalletId), '1.50/0.00');
      });

      it('records no fee or commission when the fee is 0 (promotion)', async () => {
        const w = await funded(env, '400.00');
        const agent = await env.newWallet();
        const paymentId = uuid();
        await env.service.hold({ walletId: w, paymentId, amount: '350.00' });
        await env.service.capture({
          walletId: w, paymentId, feeAmount: '0.00', commissionAmount: '0.00', agentWalletId: agent
        });
        assert.equal(await bal(env, w), '50.00/0.00');
        assert.equal(await bal(env, agent), '0.00/0.00');
        assert.equal((await env.service.getHistory(env.payLinkWalletId)).total, 0);
        assert.equal((await env.service.getHistory(agent)).total, 0);
      });

      it('is idempotent: a second capture does not charge or credit again', async () => {
        const w = await funded(env, '400.00');
        const agent = await env.newWallet();
        const paymentId = uuid();
        await env.service.hold({ walletId: w, paymentId, amount: '352.50' });
        const args = {
          walletId: w, paymentId, feeAmount: '2.50', commissionAmount: '1.00', agentWalletId: agent
        };
        await env.service.capture(args);
        const again = await env.service.capture(args);
        assert.equal(again.alreadyProcessed, true);
        assert.equal(await bal(env, w), '47.50/0.00');
        assert.equal(await bal(env, agent), '1.00/0.00');
        assert.equal(await bal(env, env.payLinkWalletId), '1.50/0.00');
      });

      it('refuses capture without a hold, and capture after release', async () => {
        const w = await funded(env, '400.00');
        await assertCode(env.service.capture({ walletId: w, paymentId: uuid() }), 'HOLD_NOT_FOUND');
        const paymentId = uuid();
        await env.service.hold({ walletId: w, paymentId, amount: '100.00' });
        await env.service.release({ walletId: w, paymentId });
        await assertCode(env.service.capture({ walletId: w, paymentId }), 'INVALID_HOLD_STATE');
        assert.equal(await bal(env, w), '400.00/0.00');
      });

      it('rejects inconsistent fee/commission and leaves the hold intact', async () => {
        const w = await funded(env, '400.00');
        const agent = await env.newWallet();
        const paymentId = uuid();
        await env.service.hold({ walletId: w, paymentId, amount: '100.00' });
        await assertCode(env.service.capture({ walletId: w, paymentId, feeAmount: '100.01' }), 'INVALID_FEE');
        await assertCode(env.service.capture({
          walletId: w, paymentId, feeAmount: '1.00', commissionAmount: '1.50', agentWalletId: agent
        }), 'INVALID_FEE');
        await assertCode(env.service.capture({
          walletId: w, paymentId, feeAmount: '2.00', commissionAmount: '1.00'
        }), 'INVALID_FEE');
        await assertCode(env.service.capture({
          walletId: w, paymentId, feeAmount: '2.00', commissionAmount: '1.00', agentWalletId: uuid()
        }), 'WALLET_NOT_FOUND');
        await assertCode(env.service.capture({ walletId: w, paymentId, feeAmount: '-1.00' }), 'INVALID_AMOUNT');
        assert.equal(await bal(env, w), '300.00/100.00');
        const ok = await env.service.capture({ walletId: w, paymentId, feeAmount: '2.00' });
        assert.equal(ok.status, 'CAPTURED');
        assert.equal(await bal(env, w), '300.00/0.00');
      });
    });

    describe('release (US-27)', () => {
      it('returns the held amount to available', async () => {
        const w = await funded(env, '400.00');
        const paymentId = uuid();
        await env.service.hold({ walletId: w, paymentId, amount: '352.50' });
        const res = await env.service.release({ walletId: w, paymentId, reason: 'biller refused (E42)' });
        assert.equal(res.status, 'RELEASED');
        assert.equal(await bal(env, w), '400.00/0.00');
        const releases = (await allEntries(env, w)).filter((e) => e.type === 'RELEASE');
        assert.equal(releases.length, 2);
        assert.ok(releases[0].reason.includes('E42'));
      });

      it('releases only once even if triggered again (duplicate refund trigger)', async () => {
        const w = await funded(env, '400.00');
        const paymentId = uuid();
        await env.service.hold({ walletId: w, paymentId, amount: '352.50' });
        await env.service.release({ walletId: w, paymentId });
        const again = await env.service.release({ walletId: w, paymentId });
        assert.equal(again.alreadyProcessed, true);
        assert.equal(await bal(env, w), '400.00/0.00');
        assert.equal((await allEntries(env, w)).filter((e) => e.type === 'RELEASE').length, 2);
      });

      it('refuses to release an unknown or already-captured hold', async () => {
        const w = await funded(env, '400.00');
        await assertCode(env.service.release({ walletId: w, paymentId: uuid() }), 'HOLD_NOT_FOUND');
        const paymentId = uuid();
        await env.service.hold({ walletId: w, paymentId, amount: '100.00' });
        await env.service.capture({ walletId: w, paymentId });
        await assertCode(env.service.release({ walletId: w, paymentId }), 'INVALID_HOLD_STATE');
        assert.equal(await bal(env, w), '300.00/0.00');
      });
    });

    describe('concurrency (US-18, US-16, NFR-02)', () => {
      it('two simultaneous 352.50 holds on 400.00: exactly one succeeds, every time', async () => {
        for (let round = 0; round < 30; round += 1) {
          const w = await funded(env, '400.00');
          const results = await Promise.allSettled([
            env.service.hold({ walletId: w, paymentId: uuid(), amount: '352.50' }),
            env.service.hold({ walletId: w, paymentId: uuid(), amount: '352.50' })
          ]);
          const ok = results.filter((r) => r.status === 'fulfilled');
          const failed = results.filter((r) => r.status === 'rejected');
          assert.equal(ok.length, 1, `round ${round}`);
          assert.equal(failed.length, 1, `round ${round}`);
          assert.equal(failed[0].reason.code, 'INSUFFICIENT_FUNDS');
          assert.equal(await bal(env, w), '47.50/352.50');
        }
      });

      it('20 simultaneous holds of 50.00 on 400.00: exactly 8 succeed and balance never goes negative', async () => {
        const w = await funded(env, '400.00');
        const results = await Promise.allSettled(Array.from({ length: 20 }, () =>
          env.service.hold({ walletId: w, paymentId: uuid(), amount: '50.00' })));
        assert.equal(results.filter((r) => r.status === 'fulfilled').length, 8);
        for (const r of results.filter((x) => x.status === 'rejected')) {
          assert.equal(r.reason.code, 'INSUFFICIENT_FUNDS');
        }
        assert.equal(await bal(env, w), '0.00/400.00');
      });

      it('the same payment held 10 times at once creates exactly one hold', async () => {
        const w = await funded(env, '400.00');
        const paymentId = uuid();
        const results = await Promise.all(Array.from({ length: 10 }, () =>
          env.service.hold({ walletId: w, paymentId, amount: '352.50' })));
        assert.equal(results.filter((r) => !r.alreadyProcessed).length, 1);
        assert.equal(await bal(env, w), '47.50/352.50');
        assert.equal((await allEntries(env, w)).filter((e) => e.type === 'HOLD').length, 2);
      });

      it('capture and release racing on one hold: exactly one wins, never both', async () => {
        for (let round = 0; round < 20; round += 1) {
          const w = await funded(env, '400.00');
          const paymentId = uuid();
          await env.service.hold({ walletId: w, paymentId, amount: '352.50' });
          const results = await Promise.allSettled([
            env.service.capture({ walletId: w, paymentId, feeAmount: '2.50' }),
            env.service.release({ walletId: w, paymentId })
          ]);
          assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1, `round ${round}`);
          const loser = results.find((r) => r.status === 'rejected');
          assert.equal(loser.reason.code, 'INVALID_HOLD_STATE');
          const state = await bal(env, w);
          assert.ok(state === '47.50/0.00' || state === '400.00/0.00', `round ${round}: ${state}`);
        }
      });

      it('10 simultaneous release triggers release the hold once', async () => {
        const w = await funded(env, '400.00');
        const paymentId = uuid();
        await env.service.hold({ walletId: w, paymentId, amount: '352.50' });
        const results = await Promise.all(Array.from({ length: 10 }, () =>
          env.service.release({ walletId: w, paymentId })));
        assert.equal(results.filter((r) => !r.alreadyProcessed).length, 1);
        assert.equal(await bal(env, w), '400.00/0.00');
        assert.equal((await allEntries(env, w)).filter((e) => e.type === 'RELEASE').length, 2);
      });

      it('10 simultaneous captures charge once and credit the fee once', async () => {
        const w = await funded(env, '400.00');
        const paymentId = uuid();
        await env.service.hold({ walletId: w, paymentId, amount: '352.50' });
        await Promise.all(Array.from({ length: 10 }, () =>
          env.service.capture({ walletId: w, paymentId, feeAmount: '2.50' })));
        assert.equal(await bal(env, w), '47.50/0.00');
        assert.equal(await bal(env, env.payLinkWalletId), '2.50/0.00');
      });
    });

    describe('ledger integrity (US-06, NFR-05, US-33)', () => {
      it('balance equals the sum of the ledger entries, per bucket', async () => {
        const w = await funded(env, '1000.00');
        const agent = await env.newWallet();
        const p1 = uuid();
        const p2 = uuid();
        const p3 = uuid();
        await env.service.hold({ walletId: w, paymentId: p1, amount: '300.00' });
        await env.service.hold({ walletId: w, paymentId: p2, amount: '200.50' });
        await env.service.hold({ walletId: w, paymentId: p3, amount: '99.99' });
        await env.service.capture({
          walletId: w, paymentId: p1, feeAmount: '2.50', commissionAmount: '1.00', agentWalletId: agent
        });
        await env.service.release({ walletId: w, paymentId: p2 });
        for (const walletId of [w, agent, env.payLinkWalletId]) {
          const entries = await allEntries(env, walletId);
          const sum = { AVAILABLE: 0, HELD: 0 };
          for (const e of entries) {
            sum[e.bucket] += money.toCents(e.amount.replace('-', '')) * (e.amount.startsWith('-') ? -1 : 1);
          }
          const b = await env.service.getBalance(walletId);
          assert.equal(b.available, money.formatCents(sum.AVAILABLE));
          assert.equal(b.held, money.formatCents(sum.HELD));
        }
        assert.equal(await bal(env, w), '600.01/99.99');
      });

      it('every ledger entry has exactly one audit record', async () => {
        const w = await funded(env, '500.00');
        const agent = await env.newWallet();
        const p1 = uuid();
        const p2 = uuid();
        await env.service.hold({ walletId: w, paymentId: p1, amount: '100.00' });
        await env.service.hold({ walletId: w, paymentId: p2, amount: '100.00' });
        await env.service.capture({
          walletId: w, paymentId: p1, feeAmount: '2.50', commissionAmount: '1.00', agentWalletId: agent
        });
        await env.service.release({ walletId: w, paymentId: p2 });
        for (const walletId of [w, agent, env.payLinkWalletId]) {
          const total = (await env.service.getHistory(walletId)).total;
          assert.equal(await env.store.countAuditsForWallet(walletId), total);
        }
      });

      it('operations on one wallet never change another wallet', async () => {
        const a = await funded(env, '400.00');
        const b = await funded(env, '100.00');
        const paymentId = uuid();
        await env.service.hold({ walletId: a, paymentId, amount: '300.00' });
        await env.service.capture({ walletId: a, paymentId });
        assert.equal(await bal(env, b), '100.00/0.00');
        assert.equal((await env.service.getHistory(b)).total, 1);
      });

      it('history is newest first, paginated, with type, amount and date (US-04)', async () => {
        const w = await env.newWallet();
        for (let i = 1; i <= 5; i += 1) {
          await env.service.topUp({ walletId: w, amount: `${i}.00`, reference: `r-${i}` });
        }
        const page = await env.service.getHistory(w, { limit: 2, offset: 0 });
        assert.equal(page.total, 5);
        assert.deepEqual(page.entries.map((e) => e.amount), ['5.00', '4.00']);
        const next = await env.service.getHistory(w, { limit: 2, offset: 2 });
        assert.deepEqual(next.entries.map((e) => e.amount), ['3.00', '2.00']);
        const last = await env.service.getHistory(w, { limit: 2, offset: 4 });
        assert.deepEqual(last.entries.map((e) => e.amount), ['1.00']);
        assert.equal(page.entries[0].type, 'TOPUP');
        assert.ok(!Number.isNaN(Date.parse(page.entries[0].createdAt)));
        for (const bad of [{ limit: 0 }, { limit: 201 }, { limit: 1.5 }, { offset: -1 }, { limit: '5' }]) {
          await assertCode(env.service.getHistory(w, bad), 'INVALID_PAGINATION');
        }
      });
    });

    describe('atomicity', () => {
      function faultyStore(store, failOnEntryNumber) {
        const faulty = Object.create(store);
        faulty.transaction = (ids, fn) => store.transaction(ids, async (tx) => {
          let count = 0;
          const wrapped = Object.create(tx);
          wrapped.addEntry = async (spec) => {
            count += 1;
            if (count === failOnEntryNumber) {
              throw new Error('injected failure');
            }
            return tx.addEntry(spec);
          };
          return fn(wrapped);
        });
        return faulty;
      }

      it('a failure half-way through a hold leaves no partial ledger rows', async () => {
        const w = await funded(env, '400.00');
        const broken = env.serviceFor(faultyStore(env.store, 2));
        await assert.rejects(broken.hold({ walletId: w, paymentId: uuid(), amount: '100.00' }), /injected failure/);
        assert.equal(await bal(env, w), '400.00/0.00');
        assert.equal((await env.service.getHistory(w)).total, 1);
        assert.equal(await env.store.countAuditsForWallet(w), 1);
      });

      it('a failure while recording the fee rolls back the whole capture', async () => {
        const w = await funded(env, '400.00');
        const paymentId = uuid();
        await env.service.hold({ walletId: w, paymentId, amount: '100.00' });
        const broken = env.serviceFor(faultyStore(env.store, 2));
        await assert.rejects(
          broken.capture({ walletId: w, paymentId, feeAmount: '2.00' }), /injected failure/);
        assert.equal(await bal(env, w), '300.00/100.00');
        assert.equal(await bal(env, env.payLinkWalletId), '0.00/0.00');
        const ok = await env.service.capture({ walletId: w, paymentId, feeAmount: '2.00' });
        assert.equal(ok.alreadyProcessed, false);
        assert.equal(await bal(env, env.payLinkWalletId), '2.00/0.00');
      });
    });
  });
}

module.exports = { defineWalletServiceContract };
