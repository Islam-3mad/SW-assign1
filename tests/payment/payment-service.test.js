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