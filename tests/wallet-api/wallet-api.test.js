'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startApi } = require('./helpers');

describe('Wallet API', () => {
  let api;
  beforeEach(async () => {
    api = await startApi();
  });
  afterEach(async () => {
    await api.close();
  });

  const key = () => ({ 'Idempotency-Key': `k-${crypto.randomUUID()}` });

  describe('authentication', () => {
    it('401 without a token, with a bad token, and with a malformed header', async () => {
      for (const path of ['/balance', '/transactions']) {
        const none = await api.call('GET', path);
        assert.equal(none.status, 401);
        assert.equal(none.body.error.code, 'UNAUTHENTICATED');
        assert.equal(none.headers.get('www-authenticate'), 'Bearer');
        const bad = await api.call('GET', path, { headers: { Authorization: 'Bearer nope' } });
        assert.equal(bad.status, 401);
        const malformed = await api.call('GET', path, { headers: { Authorization: 'Basic abc' } });
        assert.equal(malformed.status, 401);
      }
      const topup = await api.call('POST', '/topups', { body: { amount: '10.00', method: 'card' }, headers: key() });
      assert.equal(topup.status, 401);
    });
  });

  describe('GET /balance (US-04)', () => {
    it('returns zero balances for a fresh wallet', async () => {
      const res = await api.call('GET', '/balance', { as: 'alice' });
      assert.equal(res.status, 200);
      assert.deepEqual(res.body, { walletId: api.wallets.alice, currency: 'EGP', available: '0.00', held: '0.00' });
      assert.match(res.headers.get('content-type'), /application\/json/);
      assert.equal(res.headers.get('cache-control'), 'no-store');
    });

    it('404 WALLET_NOT_FOUND for a user who has no wallet', async () => {
      const res = await api.call('GET', '/balance', { as: 'admin' });
      assert.equal(res.status, 404);
      assert.equal(res.body.error.code, 'WALLET_NOT_FOUND');
    });

    it('shows held money in held and not in available', async () => {
      await api.fund('alice', '400.00');
      await api.service.hold({ walletId: api.wallets.alice, paymentId: crypto.randomUUID(), amount: '352.50' });
      const res = await api.call('GET', '/balance', { as: 'alice' });
      assert.equal(res.body.available, '47.50');
      assert.equal(res.body.held, '352.50');
    });

    it('returns only the caller\'s own wallet, ignoring any walletId/userId in the request', async () => {
      await api.fund('alice', '100.00');
      await api.fund('bob', '999.00');
      const res = await api.call('GET', `/balance?walletId=${api.wallets.bob}&userId=${api.users.bob.userId}`, { as: 'alice' });
      assert.equal(res.body.walletId, api.wallets.alice);
      assert.equal(res.body.available, '100.00');
      const hist = await api.call('GET', `/transactions?walletId=${api.wallets.bob}`, { as: 'alice' });
      assert.equal(hist.body.walletId, api.wallets.alice);
      assert.equal(hist.body.entries.length, 1);
      assert.equal(hist.body.entries[0].amount, '100.00');
    });
  });

  describe('GET /transactions (US-04)', () => {
    it('returns an empty history for a wallet with no transactions', async () => {
      const res = await api.call('GET', '/transactions', { as: 'alice' });
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.entries, []);
      assert.deepEqual(res.body.pagination, { limit: 50, offset: 0, total: 0 });
    });

    it('404 for a user without a wallet', async () => {
      const res = await api.call('GET', '/transactions', { as: 'admin' });
      assert.equal(res.status, 404);
      assert.equal(res.body.error.code, 'WALLET_NOT_FOUND');
    });

    it('lists newest first with type, amount and date', async () => {
      for (const amount of ['10.00', '20.00', '30.00']) {
        await api.fund('alice', amount);
      }
      const res = await api.call('GET', '/transactions', { as: 'alice' });
      assert.deepEqual(res.body.entries.map((e) => e.amount), ['30.00', '20.00', '10.00']);
      const first = res.body.entries[0];
      assert.equal(first.type, 'TOPUP');
      assert.equal(first.bucket, 'AVAILABLE');
      assert.ok(!Number.isNaN(Date.parse(first.createdAt)));
      assert.equal(res.body.pagination.total, 3);
    });

    it('supports limit and offset', async () => {
      for (const amount of ['1.00', '2.00', '3.00', '4.00']) {
        await api.fund('alice', amount);
      }
      const res = await api.call('GET', '/transactions?limit=2&offset=1', { as: 'alice' });
      assert.deepEqual(res.body.entries.map((e) => e.amount), ['3.00', '2.00']);
      assert.deepEqual(res.body.pagination, { limit: 2, offset: 1, total: 4 });
    });

    it('400 INVALID_PAGINATION for bad limit/offset (including repeated params)', async () => {
      for (const qs of ['limit=0', 'limit=201', 'limit=abc', 'limit=-1', 'limit=1.5', 'offset=-1', 'limit=1&limit=2']) {
        const res = await api.call('GET', `/transactions?${qs}`, { as: 'alice' });
        assert.equal(res.status, 400, qs);
        assert.equal(res.body.error.code, 'INVALID_PAGINATION', qs);
      }
    });
  });

  describe('POST /topups by card (US-05)', () => {
    it('adds the amount to the available balance', async () => {
      const res = await api.call('POST', '/topups', {
        as: 'alice', headers: key(), body: { amount: '500.00', method: 'card', cardToken: 'tok_ok' }
      });
      assert.equal(res.status, 201);
      assert.equal(res.body.duplicate, false);
      assert.equal(res.body.topUp.amount, '500.00');
      assert.equal(res.body.topUp.type, 'TOPUP');
      assert.equal(res.body.balance.available, '500.00');
      const bal = await api.call('GET', '/balance', { as: 'alice' });
      assert.equal(bal.body.available, '500.00');
    });

    it('accepts a numeric amount with up to 2 decimals', async () => {
      const res = await api.call('POST', '/topups', {
        as: 'alice', headers: key(), body: { amount: 12.5, method: 'card', cardToken: 'tok_ok' }
      });
      assert.equal(res.status, 201);
      assert.equal(res.body.topUp.amount, '12.50');
    });

    it('a declined card returns the reason and leaves balance and ledger unchanged', async () => {
      await api.fund('alice', '50.00');
      for (const [token, reason] of [['tok_declined', /declined/], ['tok_expired', /expired/], [undefined, /missing/]]) {
        const res = await api.call('POST', '/topups', {
          as: 'alice', headers: key(), body: { amount: '500.00', method: 'card', cardToken: token }
        });
        assert.equal(res.status, 422);
        assert.equal(res.body.error.code, 'TOPUP_DECLINED');
        assert.match(res.body.error.message, reason);
      }
      const bal = await api.call('GET', '/balance', { as: 'alice' });
      assert.equal(bal.body.available, '50.00');
      const hist = await api.call('GET', '/transactions', { as: 'alice' });
      assert.equal(hist.body.pagination.total, 1);
    });

    it('is idempotent: same key twice credits once and charges the card once', async () => {
      const headers = { 'Idempotency-Key': 'retry-1' };
      const body = { amount: '500.00', method: 'card', cardToken: 'tok_ok' };
      const first = await api.call('POST', '/topups', { as: 'alice', headers, body });
      const second = await api.call('POST', '/topups', { as: 'alice', headers, body });
      assert.equal(first.status, 201);
      assert.equal(second.status, 200);
      assert.equal(second.body.duplicate, true);
      assert.equal(second.body.topUp.id, first.body.topUp.id);
      assert.equal(second.body.balance.available, '500.00');
      assert.equal(api.cardGateway.calls.length, 1);
    });

    it('same key with a different amount is a 409 conflict and credits nothing extra', async () => {
      const headers = { 'Idempotency-Key': 'retry-2' };
      await api.call('POST', '/topups', { as: 'alice', headers, body: { amount: '100.00', method: 'card', cardToken: 'tok_ok' } });
      const res = await api.call('POST', '/topups', { as: 'alice', headers, body: { amount: '200.00', method: 'card', cardToken: 'tok_ok' } });
      assert.equal(res.status, 409);
      assert.equal(res.body.error.code, 'DUPLICATE_REFERENCE_CONFLICT');
      assert.equal((await api.call('GET', '/balance', { as: 'alice' })).body.available, '100.00');
    });

    it('10 concurrent identical requests credit once', async () => {
      const headers = { 'Idempotency-Key': 'burst' };
      const body = { amount: '100.00', method: 'card', cardToken: 'tok_ok' };
      const results = await Promise.all(Array.from({ length: 10 }, () =>
        api.call('POST', '/topups', { as: 'alice', headers, body })));
      assert.equal(results.filter((r) => r.status === 201).length, 1);
      assert.equal(results.filter((r) => r.status === 200).length, 9);
      assert.equal((await api.call('GET', '/balance', { as: 'alice' })).body.available, '100.00');
    });
  });

  describe('POST /topups validation', () => {
    it('400 when the Idempotency-Key header is missing or invalid', async () => {
      const body = { amount: '10.00', method: 'card', cardToken: 'tok_ok' };
      const missing = await api.call('POST', '/topups', { as: 'alice', body });
      assert.equal(missing.status, 400);
      assert.equal(missing.body.error.code, 'IDEMPOTENCY_KEY_REQUIRED');
      const invalid = await api.call('POST', '/topups', { as: 'alice', body, headers: { 'Idempotency-Key': 'has space' } });
      assert.equal(invalid.status, 400);
      assert.equal(invalid.body.error.code, 'INVALID_REFERENCE');
    });

    it('400 INVALID_AMOUNT for zero, negative, 3 decimals, text and missing amounts', async () => {
      for (const amount of ['0', '0.00', '-5', '10.001', 'abc', '1e3', '', null, undefined, [], {}, true]) {
        const res = await api.call('POST', '/topups', {
          as: 'alice', headers: key(), body: { amount, method: 'card', cardToken: 'tok_ok' }
        });
        assert.equal(res.status, 400, JSON.stringify(amount));
        assert.equal(res.body.error.code, 'INVALID_AMOUNT', JSON.stringify(amount));
      }
      assert.equal(api.cardGateway.calls.length, 0);
    });

    it('400 INVALID_METHOD, INVALID_BODY and INVALID_JSON; 413 for huge bodies', async () => {
      const method = await api.call('POST', '/topups', { as: 'alice', headers: key(), body: { amount: '10.00', method: 'paypal' } });
      assert.equal(method.body.error.code, 'INVALID_METHOD');
      const arrayBody = await api.call('POST', '/topups', { as: 'alice', headers: key(), body: [1, 2] });
      assert.equal(arrayBody.status, 400);
      assert.equal(arrayBody.body.error.code, 'INVALID_BODY');
      const nullBody = await api.call('POST', '/topups', { as: 'alice', headers: key(), rawBody: 'null' });
      assert.equal(nullBody.body.error.code, 'INVALID_BODY');
      const broken = await api.call('POST', '/topups', { as: 'alice', headers: key(), rawBody: '{"amount": ' });
      assert.equal(broken.status, 400);
      assert.equal(broken.body.error.code, 'INVALID_JSON');
      const empty = await api.call('POST', '/topups', { as: 'alice', headers: key(), rawBody: '' });
      assert.equal(empty.body.error.code, 'INVALID_AMOUNT');
      const huge = await api.call('POST', '/topups', {
        as: 'alice', headers: key(), body: { amount: '1.00', method: 'card', pad: 'x'.repeat(20000) }
      });
      assert.equal(huge.status, 413);
      assert.equal(huge.body.error.code, 'PAYLOAD_TOO_LARGE');
    });

    it('404 when the caller has no wallet to top up', async () => {
      const res = await api.call('POST', '/topups', {
        as: 'admin', headers: key(), body: { amount: '10.00', method: 'card', cardToken: 'tok_ok' }
      });
      assert.equal(res.status, 404);
      assert.equal(res.body.error.code, 'WALLET_NOT_FOUND');
    });
  });

  describe('POST /topups by agent cash (US-05)', () => {
    it('credits the customer wallet when the agent confirms cash', async () => {
      const res = await api.call('POST', '/topups', {
        as: 'agent', headers: key(), body: { amount: '300.00', method: 'agent_cash', customerUserId: api.users.alice.userId }
      });
      assert.equal(res.status, 201);
      assert.equal(res.body.balance.walletId, api.wallets.alice);
      assert.equal(res.body.balance.available, '300.00');
      assert.match(res.body.topUp.reason, /agent cash/);
      assert.equal((await api.call('GET', '/balance', { as: 'alice' })).body.available, '300.00');
      assert.equal((await api.call('GET', '/balance', { as: 'agent' })).body.available, '0.00');
      assert.equal(api.cardGateway.calls.length, 0);
      assert.equal(await api.store.countAuditsForWallet(api.wallets.alice), 1);
    });

    it('403 for non-agents, 400 without customerUserId, 404 for an unknown customer', async () => {
      const forbidden = await api.call('POST', '/topups', {
        as: 'alice', headers: key(), body: { amount: '300.00', method: 'agent_cash', customerUserId: api.users.bob.userId }
      });
      assert.equal(forbidden.status, 403);
      assert.equal(forbidden.body.error.code, 'FORBIDDEN');
      const missing = await api.call('POST', '/topups', {
        as: 'agent', headers: key(), body: { amount: '300.00', method: 'agent_cash' }
      });
      assert.equal(missing.status, 400);
      const unknown = await api.call('POST', '/topups', {
        as: 'agent', headers: key(), body: { amount: '300.00', method: 'agent_cash', customerUserId: crypto.randomUUID() }
      });
      assert.equal(unknown.status, 404);
      assert.equal(unknown.body.error.code, 'WALLET_NOT_FOUND');
      assert.equal((await api.call('GET', '/balance', { as: 'bob' })).body.available, '0.00');
    });

    it('card top-ups cannot target another user', async () => {
      const res = await api.call('POST', '/topups', {
        as: 'alice', headers: key(),
        body: { amount: '10.00', method: 'card', cardToken: 'tok_ok', customerUserId: api.users.bob.userId }
      });
      assert.equal(res.status, 400);
      assert.equal((await api.call('GET', '/balance', { as: 'bob' })).body.available, '0.00');
    });

    it('agent cash retry with the same key credits once', async () => {
      const headers = { 'Idempotency-Key': 'cash-1' };
      const body = { amount: '300.00', method: 'agent_cash', customerUserId: api.users.alice.userId };
      const first = await api.call('POST', '/topups', { as: 'agent', headers, body });
      const second = await api.call('POST', '/topups', { as: 'agent', headers, body });
      assert.equal(first.status, 201);
      assert.equal(second.status, 200);
      assert.equal((await api.call('GET', '/balance', { as: 'alice' })).body.available, '300.00');
    });
  });

  describe('routing', () => {
    it('405 with Allow header for a wrong method; trailing slash works', async () => {
      const wrong = await api.call('POST', '/balance', { as: 'alice', body: {} });
      assert.equal(wrong.status, 405);
      assert.equal(wrong.headers.get('allow'), 'GET');
      const put = await api.call('PUT', '/topups', { as: 'alice' });
      assert.equal(put.status, 405);
      assert.equal(put.headers.get('allow'), 'POST');
      const slash = await api.call('GET', '/balance/', { as: 'alice' });
      assert.equal(slash.status, 200);
    });

    it('404 JSON for unknown routes', async () => {
      const res = await api.call('GET', '/nothing', { as: 'alice' });
      assert.equal(res.status, 404);
      assert.equal(res.body.error.code, 'NOT_FOUND');
    });
  });

  describe('integration with the wallet service and ledger (hold / capture / release)', () => {
    async function apiView(as) {
      const balance = (await api.call('GET', '/balance', { as })).body;
      const history = (await api.call('GET', '/transactions?limit=200', { as })).body;
      return { balance, history };
    }

    function sumByBucket(entries) {
      const sum = { AVAILABLE: 0, HELD: 0 };
      for (const e of entries) {
        const negative = e.amount.startsWith('-');
        const cents = Number(e.amount.replace('-', '').replace('.', ''));
        sum[e.bucket] += negative ? -cents : cents;
      }
      return { available: (sum.AVAILABLE / 100).toFixed(2), held: (sum.HELD / 100).toFixed(2) };
    }

    it('hold then capture: API balance and history match the ledger', async () => {
      await api.fund('alice', '400.00');
      const paymentId = crypto.randomUUID();
      await api.service.hold({ walletId: api.wallets.alice, paymentId, amount: '352.50' });
      let view = await apiView('alice');
      assert.equal(view.balance.available, '47.50');
      assert.equal(view.balance.held, '352.50');
      assert.ok(view.history.entries.filter((e) => e.type === 'HOLD' && e.paymentId === paymentId).length === 2);

      await api.service.capture({ walletId: api.wallets.alice, paymentId, feeAmount: '2.50' });
      view = await apiView('alice');
      assert.equal(view.balance.available, '47.50');
      assert.equal(view.balance.held, '0.00');
      assert.equal(view.history.entries[0].type, 'CHARGE');
      assert.equal(view.history.entries[0].amount, '-352.50');
      assert.deepEqual(sumByBucket(view.history.entries), { available: view.balance.available, held: view.balance.held });
    });

    it('hold then release: money returns to available and history shows the release', async () => {
      await api.fund('alice', '400.00');
      const paymentId = crypto.randomUUID();
      await api.service.hold({ walletId: api.wallets.alice, paymentId, amount: '352.50' });
      await api.service.release({ walletId: api.wallets.alice, paymentId, reason: 'biller refused' });
      await api.service.release({ walletId: api.wallets.alice, paymentId });
      const view = await apiView('alice');
      assert.equal(view.balance.available, '400.00');
      assert.equal(view.balance.held, '0.00');
      assert.equal(view.history.entries.filter((e) => e.type === 'RELEASE').length, 2);
      assert.deepEqual(sumByBucket(view.history.entries), { available: '400.00', held: '0.00' });
    });

    it('insufficient funds leaves the API view unchanged', async () => {
      await api.fund('alice', '100.00');
      await assert.rejects(
        api.service.hold({ walletId: api.wallets.alice, paymentId: crypto.randomUUID(), amount: '352.50' }),
        (err) => err.code === 'INSUFFICIENT_FUNDS');
      const view = await apiView('alice');
      assert.equal(view.balance.available, '100.00');
      assert.equal(view.history.pagination.total, 1);
    });

    it('the agent sees the commission in its own wallet via the API (US-29)', async () => {
      await api.fund('alice', '400.00');
      const paymentId = crypto.randomUUID();
      await api.service.hold({ walletId: api.wallets.alice, paymentId, amount: '352.50' });
      await api.service.capture({
        walletId: api.wallets.alice, paymentId, feeAmount: '2.50', commissionAmount: '1.00', agentWalletId: api.wallets.agent
      });
      const agent = await apiView('agent');
      assert.equal(agent.balance.available, '1.00');
      assert.equal(agent.history.entries[0].type, 'COMMISSION');
      assert.equal((await api.service.getBalance(api.payLinkWalletId)).available, '1.50');
    });

    it('concurrent holds: the API never shows a negative balance (US-18)', async () => {
      await api.fund('alice', '400.00');
      await Promise.allSettled([
        api.service.hold({ walletId: api.wallets.alice, paymentId: crypto.randomUUID(), amount: '352.50' }),
        api.service.hold({ walletId: api.wallets.alice, paymentId: crypto.randomUUID(), amount: '352.50' })
      ]);
      const view = await apiView('alice');
      assert.equal(view.balance.available, '47.50');
      assert.equal(view.balance.held, '352.50');
    });
  });
});

describe('Wallet router as middleware', () => {
  it('calls next() for paths it does not own (Express-style mounting)', async () => {
    const api = await startApi({
      wrap: (router) => (req, res) => router(req, res, () => {
        res.statusCode = 418;
        res.end('next');
      })
    });
    try {
      const res = await api.call('GET', '/something-else', { as: 'alice' });
      assert.equal(res.status, 418);
      assert.equal(res.text, 'next');
      const own = await api.call('GET', '/balance', { as: 'alice' });
      assert.equal(own.status, 200);
    } finally {
      await api.close();
    }
  });

  it('reuses req.body when a body parser (express.json) already ran', async () => {
    const api = await startApi({
      wrap: (router) => async (req, res) => {
        if (req.method === 'POST') {
          const chunks = [];
          for await (const chunk of req) {
            chunks.push(chunk);
          }
          req.body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        }
        return router(req, res);
      }
    });
    try {
      const res = await api.call('POST', '/topups', {
        as: 'alice', headers: { 'Idempotency-Key': 'pre-parsed' }, body: { amount: '25.00', method: 'card', cardToken: 'tok_ok' }
      });
      assert.equal(res.status, 201);
      assert.equal(res.body.balance.available, '25.00');
    } finally {
      await api.close();
    }
  });
});
