'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const { WalletService, MemoryStore } = require('../../src/wallet');
const { StaticTokenAuthenticator } = require('../../src/wallet-api');
const { MemoryPaymentStore } = require('../../src/payment/stores/memory-store');
const { FeeCalculator } = require('../../src/payment/fees');
const { LimitsChecker } = require('../../src/payment/limits');
const { PaymentService } = require('../../src/payment/payment-service');
const { createPaymentRouter } = require('../../src/payment-api');

const feeConfig = {
  fees: { ElectroCo: { type: 'FIXED', fee: '2.50' } },
  agentCommissionPercent: 40,
  promotion: null
};
const limitsConfig = { minPayment: '5.00', maxPayment: '10000.00', dailyLimit: { BASIC: '5000.00', VERIFIED: '30000.00' } };

async function withApi({ balance = '400.00', payResult = { status: 'SUCCESS' } } = {}, fn) {
  const walletStore = new MemoryStore();
  const payLink = await walletStore.createWallet({ id: crypto.randomUUID(), userId: crypto.randomUUID(), currency: 'EGP' });
  const wallet = new WalletService({ store: walletStore, payLinkWalletId: payLink.id, systemActorId: crypto.randomUUID() });
  const customerId = crypto.randomUUID();
  const otherId = crypto.randomUUID();
  const { id: walletId } = await wallet.createWallet({ userId: customerId });
  await wallet.topUp({ walletId, amount: balance, reference: 'seed-1' });

  const calls = [];
  const billers = {
    get: () => ({
      inquire: async () => ({ status: 'SUCCESS', amountCents: 35000 }),
      pay: async (ref) => { calls.push(ref); return payResult; }
    })
  };
  const paymentService = new PaymentService({
    wallet, store: new MemoryPaymentStore(), fees: new FeeCalculator(feeConfig), limits: new LimitsChecker(limitsConfig),
    billers, bus: { publish: async () => {} }, levelOf: async () => 'BASIC'
  });
  const authenticator = new StaticTokenAuthenticator({
    tokA: { userId: customerId, role: 'CUSTOMER' },
    tokB: { userId: otherId, role: 'CUSTOMER' }
  });
  const server = http.createServer(createPaymentRouter({ paymentService, authenticator, logger: { error() {} } }));
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { token = 'tokA', key, body } = {}) => {
    const headers = { 'Content-Type': 'application/json' };
    if (token) { headers.Authorization = `Bearer ${token}`; }
    if (key) { headers['Idempotency-Key'] = key; }
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  try {
    await fn({ call, calls });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const payBody = { billerCode: 'ElectroCo', fields: { meterNumber: '12345' }, amount: '350.00' };

test('401 without a token', async () => {
  await withApi({}, async ({ call }) => {
    const r = await call('POST', '/', { token: null, key: 'k1', body: payBody });
    assert.equal(r.status, 401);
  });
});

test('POST /inquiry returns amount, fee and total', async () => {
  await withApi({}, async ({ call }) => {
    const r = await call('POST', '/inquiry', { body: { billerCode: 'ElectroCo', fields: { meterNumber: '12345' } } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { billerCode: 'ElectroCo', amount: '350.00', fee: '2.50', total: '352.50' });
  });
});

test('POST / pays and returns 200 COMPLETED', async () => {
  await withApi({}, async ({ call }) => {
    const r = await call('POST', '/', { key: 'k1', body: payBody });
    assert.equal(r.status, 200);
    assert.equal(r.body.state, 'COMPLETED');
    assert.equal(r.body.total, '352.50');
  });
});

test('400 INVALID_IDEMPOTENCY_KEY without the header', async () => {
  await withApi({}, async ({ call }) => {
    const r = await call('POST', '/', { body: payBody });
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, 'INVALID_IDEMPOTENCY_KEY');
  });
});

test('HARD CASE 1 over HTTP: same key twice -> one charge, second is a duplicate', async () => {
  await withApi({}, async ({ call, calls }) => {
    const a = await call('POST', '/', { key: 'k1', body: payBody });
    const b = await call('POST', '/', { key: 'k1', body: payBody });
    assert.equal(b.body.duplicate, true);
    assert.equal(b.body.paymentId, a.body.paymentId);
    assert.equal(calls.length, 1);
  });
});

test('insufficient funds -> 422 with state REJECTED and a reason', async () => {
  await withApi({ balance: '100.00' }, async ({ call }) => {
    const r = await call('POST', '/', { key: 'k1', body: payBody });
    assert.equal(r.status, 422);
    assert.equal(r.body.state, 'REJECTED');
    assert.equal(r.body.reason, 'INSUFFICIENT_FUNDS');
  });
});

test('biller gives no answer -> 202 UNKNOWN (being processed)', async () => {
  await withApi({ payResult: { status: 'UNKNOWN' } }, async ({ call }) => {
    const r = await call('POST', '/', { key: 'k1', body: payBody });
    assert.equal(r.status, 202);
    assert.equal(r.body.state, 'UNKNOWN');
  });
});

test('GET /:id returns state and history to the owner, 404 to anyone else', async () => {
  await withApi({}, async ({ call }) => {
    const paid = await call('POST', '/', { key: 'k1', body: payBody });
    const own = await call('GET', `/${paid.body.paymentId}`);
    assert.equal(own.status, 200);
    assert.deepEqual(own.body.history.map((h) => h.to), ['INITIATED', 'FUNDS_HELD', 'SENT_TO_BILLER', 'COMPLETED']);
    const other = await call('GET', `/${paid.body.paymentId}`, { token: 'tokB' });
    assert.equal(other.status, 404);
    assert.equal(other.body.error.code, 'PAYMENT_NOT_FOUND');
  });
});

test('404 for an unknown biller on inquiry-less pay, 405 for a wrong method', async () => {
  await withApi({}, async ({ call }) => {
    const bad = await call('POST', '/', { key: 'k1', body: { ...payBody, billerCode: 'Nope' } });
    assert.equal(bad.status, 404);
    const wrong = await call('GET', '/inquiry');
    assert.equal(wrong.status, 405);
  });
});