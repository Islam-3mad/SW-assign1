'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { WalletService, MemoryStore } = require('../../src/wallet');
const { MemoryPaymentStore } = require('../../src/payment/stores/memory-store');
const { FeeCalculator } = require('../../src/payment/fees');
const { LimitsChecker } = require('../../src/payment/limits');
const { PaymentService } = require('../../src/payment/payment-service');

const feeConfig = {
  fees: {
    ElectroCo: { type: 'FIXED', fee: '2.50' },
    AquaCo: { type: 'FIXED', fee: '2.50' },
    TopUpNet: { type: 'PERCENT', basisPoints: 150, min: '1.00' }
  },
  agentCommissionPercent: 40,
  promotion: null
};

const limitsConfig = {
  minPayment: '5.00',
  maxPayment: '10000.00',
  dailyLimit: { BASIC: '5000.00', VERIFIED: '30000.00' }
};

function fakeBiller(result = { status: 'SUCCESS' }) {
  const calls = [];
  return {
    calls,
    get: () => ({
      pay: async (paymentRef, amountCents, fields) => {
        calls.push({ paymentRef, amountCents, fields });
        return result;
      }
    })
  };
}

function fakeBus() {
  const events = [];
  return { events, publish: async (event) => { events.push(event); } };
}

async function setup({ balance = '400.00', billerResult } = {}) {
  const walletStore = new MemoryStore();
  const payLink = await walletStore.createWallet({
    id: crypto.randomUUID(), userId: crypto.randomUUID(), currency: 'EGP'
  });
  const wallet = new WalletService({
    store: walletStore, payLinkWalletId: payLink.id, systemActorId: crypto.randomUUID()
  });
  const customerId = crypto.randomUUID();
  const { id: walletId } = await wallet.createWallet({ userId: customerId });
  await wallet.topUp({ walletId, amount: balance, reference: 'seed-1' });

  const store = new MemoryPaymentStore();
  const billers = fakeBiller(billerResult);
  const bus = fakeBus();
  const service = new PaymentService({
    wallet,
    store,
    fees: new FeeCalculator(feeConfig),
    limits: new LimitsChecker(limitsConfig),
    billers,
    bus,
    levelOf: async () => 'BASIC'
  });
  return { service, wallet, store, billers, bus, customerId, walletId, payLinkWalletId: payLink.id };
}

function request(customerId, over = {}) {
  return {
    customerId,
    billerCode: 'ElectroCo',
    fields: { meterNumber: '12345' },
    amount: '350.00',
    idempotencyKey: 'key-1',
    ...over
  };
}

test('successful payment: Completed, total 352.50, wallet charged, fee credited to PayLink', async () => {
  const ctx = await setup();
  const r = await ctx.service.pay(request(ctx.customerId));
  assert.equal(r.state, 'COMPLETED');
  assert.equal(r.amount, '350.00');
  assert.equal(r.fee, '2.50');
  assert.equal(r.total, '352.50');
  assert.equal(r.duplicate, false);

  const balance = await ctx.wallet.getBalance(ctx.walletId);
  assert.equal(balance.available, '47.50');
  assert.equal(balance.held, '0.00');
  const payLink = await ctx.wallet.getBalance(ctx.payLinkWalletId);
  assert.equal(payLink.available, '2.50');
});

test('the biller receives the payment id as reference and the bill amount without the fee', async () => {
  const ctx = await setup();
  const r = await ctx.service.pay(request(ctx.customerId));
  assert.equal(ctx.billers.calls.length, 1);
  assert.equal(ctx.billers.calls[0].paymentRef, r.paymentId);
  assert.equal(ctx.billers.calls[0].amountCents, 35000);
  assert.deepEqual(ctx.billers.calls[0].fields, { meterNumber: '12345' });
});

test('the payment goes through exactly the allowed states, in order', async () => {
  const ctx = await setup();
  const r = await ctx.service.pay(request(ctx.customerId));
  const history = await ctx.store.getHistory(r.paymentId);
  assert.deepEqual(
    history.map((h) => h.to),
    ['INITIATED', 'FUNDS_HELD', 'SENT_TO_BILLER', 'COMPLETED']
  );
});

test('PaymentCompleted is published once, after completion, with decimal-string amount', async () => {
  const ctx = await setup();
  const r = await ctx.service.pay(request(ctx.customerId));
  assert.equal(ctx.bus.events.length, 1);
  assert.equal(ctx.bus.events[0].type, 'PaymentCompleted');
  assert.equal(ctx.bus.events[0].data.paymentRef, r.paymentId);
  assert.equal(ctx.bus.events[0].data.customerId, ctx.customerId);
  assert.equal(ctx.bus.events[0].data.biller, 'ElectroCo');
  assert.equal(ctx.bus.events[0].data.amount, '350.00');
});

test('HARD CASE 1: the same request twice -> one charge, the second returns the first result', async () => {
  const ctx = await setup();
  const first = await ctx.service.pay(request(ctx.customerId));
  const second = await ctx.service.pay(request(ctx.customerId));
  assert.equal(second.duplicate, true);
  assert.equal(second.paymentId, first.paymentId);
  assert.equal(second.state, 'COMPLETED');
  assert.equal(ctx.billers.calls.length, 1);
  assert.equal(ctx.bus.events.length, 1);
  assert.equal((await ctx.wallet.getBalance(ctx.walletId)).available, '47.50');
});

test('a customer without a wallet gets WALLET_NOT_FOUND and nothing is stored', async () => {
  const ctx = await setup();
  await assert.rejects(
    () => ctx.service.pay(request(crypto.randomUUID())),
    { code: 'WALLET_NOT_FOUND' }
  );
  assert.equal((await ctx.store.listAll()).length, 0);
});

test('an invalid amount is refused with INVALID_AMOUNT before anything is stored', async () => {
  const ctx = await setup();
  await assert.rejects(
    () => ctx.service.pay(request(ctx.customerId, { amount: '10.001' })),
    { code: 'INVALID_AMOUNT' }
  );
  assert.equal((await ctx.store.listAll()).length, 0);
});
test('amount below the minimum is stored as REJECTED with reason BELOW_MINIMUM, no hold', async () => {
  const ctx = await setup();
  const r = await ctx.service.pay(request(ctx.customerId, { amount: '4.99' }));
  assert.equal(r.state, 'REJECTED');
  assert.equal(r.reason, 'BELOW_MINIMUM');
  assert.equal(ctx.billers.calls.length, 0);
  assert.equal((await ctx.wallet.getBalance(ctx.walletId)).available, '400.00');
});

test('amount above the maximum is REJECTED with reason ABOVE_MAXIMUM', async () => {
  const ctx = await setup({ balance: '20000.00' });
  const r = await ctx.service.pay(request(ctx.customerId, { amount: '10000.01' }));
  assert.equal(r.state, 'REJECTED');
  assert.equal(r.reason, 'ABOVE_MAXIMUM');
});

test('basic account over the 5000.00 daily limit is REJECTED with DAILY_LIMIT_EXCEEDED', async () => {
  const ctx = await setup({ balance: '20000.00' });
  const a = await ctx.service.pay(request(ctx.customerId, { amount: '4000.00', idempotencyKey: 'k-a' }));
  assert.equal(a.state, 'COMPLETED');
  const b = await ctx.service.pay(request(ctx.customerId, { amount: '1000.01', idempotencyKey: 'k-b' }));
  assert.equal(b.state, 'REJECTED');
  assert.equal(b.reason, 'DAILY_LIMIT_EXCEEDED');
  assert.equal(ctx.billers.calls.length, 1);
});

test('insufficient funds: REJECTED with INSUFFICIENT_FUNDS, balance unchanged, biller not called', async () => {
  const ctx = await setup({ balance: '100.00' });
  const r = await ctx.service.pay(request(ctx.customerId));
  assert.equal(r.state, 'REJECTED');
  assert.equal(r.reason, 'INSUFFICIENT_FUNDS');
  assert.equal(ctx.billers.calls.length, 0);
  const balance = await ctx.wallet.getBalance(ctx.walletId);
  assert.equal(balance.available, '100.00');
  assert.equal(balance.held, '0.00');
});

test('a rejected payment is idempotent: the same request returns the same rejection and reason', async () => {
  const ctx = await setup({ balance: '100.00' });
  const first = await ctx.service.pay(request(ctx.customerId));
  const second = await ctx.service.pay(request(ctx.customerId));
  assert.equal(second.duplicate, true);
  assert.equal(second.paymentId, first.paymentId);
  assert.equal(second.state, 'REJECTED');
  assert.equal(second.reason, 'INSUFFICIENT_FUNDS');
});

test('a rejected payment goes INITIATED -> REJECTED in the history', async () => {
  const ctx = await setup({ balance: '100.00' });
  const r = await ctx.service.pay(request(ctx.customerId));
  const history = await ctx.store.getHistory(r.paymentId);
  assert.deepEqual(history.map((h) => h.to), ['INITIATED', 'REJECTED']);
});

test('HARD CASE 4: two simultaneous payments, balance covers one: one Completed, one Rejected, never negative', async () => {
  const ctx = await setup({ balance: '400.00' });
  const [a, b] = await Promise.all([
    ctx.service.pay(request(ctx.customerId, { idempotencyKey: 'race-a' })),
    ctx.service.pay(request(ctx.customerId, { idempotencyKey: 'race-b' }))
  ]);
  const states = [a.state, b.state].sort();
  assert.deepEqual(states, ['COMPLETED', 'REJECTED']);
  assert.equal(ctx.billers.calls.length, 1);
  const balance = await ctx.wallet.getBalance(ctx.walletId);
  assert.equal(balance.available, '47.50');
  assert.equal(balance.held, '0.00');
});
test('HARD CASE 3: AquaCo refuses with a code -> FAILED then REFUNDED, hold released, clear reason', async () => {
  const ctx = await setup({ billerResult: { status: 'FAILED', reason: 'BILLER_REFUSED', errorCode: 'E42' } });
  const r = await ctx.service.pay(request(ctx.customerId, { billerCode: 'AquaCo', fields: { accountNumber: '777' } }));
  assert.equal(r.state, 'REFUNDED');
  assert.equal(r.reason, 'BILLER_REFUSED');
  const balance = await ctx.wallet.getBalance(ctx.walletId);
  assert.equal(balance.available, '400.00');
  assert.equal(balance.held, '0.00');
  assert.equal((await ctx.wallet.getBalance(ctx.payLinkWalletId)).available, '0.00');
});

test('a refused payment goes through SENT_TO_BILLER -> FAILED -> REFUNDED in the history', async () => {
  const ctx = await setup({ billerResult: { status: 'FAILED', reason: 'BILLER_REFUSED' } });
  const r = await ctx.service.pay(request(ctx.customerId));
  const history = await ctx.store.getHistory(r.paymentId);
  assert.deepEqual(
    history.map((h) => h.to),
    ['INITIATED', 'FUNDS_HELD', 'SENT_TO_BILLER', 'FAILED', 'REFUNDED']
  );
});

test('PaymentFailed is published once with the reason and amount, and PaymentCompleted is not', async () => {
  const ctx = await setup({ billerResult: { status: 'FAILED', reason: 'AMOUNT_EXCEEDS_BILL' } });
  const r = await ctx.service.pay(request(ctx.customerId));
  assert.equal(ctx.bus.events.length, 1);
  assert.equal(ctx.bus.events[0].type, 'PaymentFailed');
  assert.equal(ctx.bus.events[0].data.paymentRef, r.paymentId);
  assert.equal(ctx.bus.events[0].data.customerId, ctx.customerId);
  assert.equal(ctx.bus.events[0].data.biller, 'ElectroCo');
  assert.equal(ctx.bus.events[0].data.amount, '350.00');
  assert.equal(ctx.bus.events[0].data.reason, 'AMOUNT_EXCEEDS_BILL');
});

test('a failed payment is idempotent: the same request returns the same refunded result', async () => {
  const ctx = await setup({ billerResult: { status: 'FAILED', reason: 'BILLER_REFUSED' } });
  const first = await ctx.service.pay(request(ctx.customerId));
  const second = await ctx.service.pay(request(ctx.customerId));
  assert.equal(second.duplicate, true);
  assert.equal(second.paymentId, first.paymentId);
  assert.equal(second.state, 'REFUNDED');
  assert.equal(ctx.billers.calls.length, 1);
  assert.equal(ctx.bus.events.length, 1);
});

test('the same FAILED result arriving again changes nothing: no second release, no second event', async () => {
  const ctx = await setup({ billerResult: { status: 'FAILED', reason: 'BILLER_REFUSED' } });
  const r = await ctx.service.pay(request(ctx.customerId));
  await ctx.service.applyBillerResult(r.paymentId, { status: 'FAILED', reason: 'BILLER_REFUSED' }, 'callback');
  await ctx.service.applyBillerResult(r.paymentId, { status: 'FAILED', reason: 'BILLER_REFUSED' }, 'requery');
  assert.equal(ctx.bus.events.length, 1);
  const balance = await ctx.wallet.getBalance(ctx.walletId);
  assert.equal(balance.available, '400.00');
  assert.equal(balance.held, '0.00');
  assert.equal((await ctx.store.findById(r.paymentId)).state, 'REFUNDED');
});