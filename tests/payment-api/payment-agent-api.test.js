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

async function withApi(fn) {
  const walletStore = new MemoryStore();
  const payLink = await walletStore.createWallet({ id: crypto.randomUUID(), userId: crypto.randomUUID(), currency: 'EGP' });
  const wallet = new WalletService({ store: walletStore, payLinkWalletId: payLink.id, systemActorId: crypto.randomUUID() });
  const customerId = crypto.randomUUID();
  const agentId = crypto.randomUUID();
  const { id: walletId } = await wallet.createWallet({ userId: customerId });
  const { id: agentWalletId } = await wallet.createWallet({ userId: agentId });
  await wallet.topUp({ walletId, amount: '400.00', reference: 'seed-1' });
  const paymentService = new PaymentService({
    wallet,
    store: new MemoryPaymentStore(),
    fees: new FeeCalculator({ fees: { ElectroCo: { type: 'FIXED', fee: '2.50' } }, agentCommissionPercent: 40, promotion: null }),
    limits: new LimitsChecker({ minPayment: '5.00', maxPayment: '10000.00', dailyLimit: { BASIC: '5000.00', VERIFIED: '30000.00' } }),
    billers: { get: () => ({ pay: async () => ({ status: 'SUCCESS' }) }) },
    bus: { publish: async () => {} },
    levelOf: async () => 'BASIC'
  });
  const authenticator = new StaticTokenAuthenticator({
    tokCustomer: { userId: customerId, role: 'CUSTOMER' },
    tokAgent: { userId: agentId, role: 'AGENT' }
  });
  const server = http.createServer(createPaymentRouter({ paymentService, authenticator, logger: { error() {} } }));
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (token, key, body) => {
    const res = await fetch(`${base}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'Idempotency-Key': key },
      body: JSON.stringify(body)
    });
    return { status: res.status, body: await res.json() };
  };
  try {
    await fn({ post, wallet, customerId, walletId, agentWalletId });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const base = { billerCode: 'ElectroCo', fields: { meterNumber: '12345' }, amount: '350.00' };

test('FR-17 over HTTP: an agent pays for a customer and earns the commission', async () => {
  await withApi(async ({ post, wallet, customerId, walletId, agentWalletId }) => {
    const r = await post('tokAgent', 'a1', { ...base, customerId });
    assert.equal(r.status, 200);
    assert.equal(r.body.state, 'COMPLETED');
    assert.equal((await wallet.getBalance(walletId)).available, '47.50');
    assert.equal((await wallet.getBalance(agentWalletId)).available, '1.00');
  });
});

test('an agent must say which customer; a customer cannot pretend to be an agent', async () => {
  await withApi(async ({ post, wallet, customerId, agentWalletId }) => {
    const missing = await post('tokAgent', 'a2', base);
    assert.equal(missing.status, 400);
    const fake = await post('tokCustomer', 'c1', { ...base, customerId: crypto.randomUUID(), agentId: customerId });
    assert.equal(fake.status, 200);
    assert.equal((await wallet.getBalance(agentWalletId)).available, '0.00');
  });
});