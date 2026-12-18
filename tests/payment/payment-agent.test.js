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
  fees: { ElectroCo: { type: 'FIXED', fee: '2.50' } },
  agentCommissionPercent: 40,
  promotion: null
};
const limitsConfig = { minPayment: '5.00', maxPayment: '10000.00', dailyLimit: { BASIC: '5000.00', VERIFIED: '30000.00' } };

async function setup({ billerResult = { status: 'SUCCESS' } } = {}) {
  const walletStore = new MemoryStore();
  const payLink = await walletStore.createWallet({ id: crypto.randomUUID(), userId: crypto.randomUUID(), currency: 'EGP' });
  const wallet = new WalletService({ store: walletStore, payLinkWalletId: payLink.id, systemActorId: crypto.randomUUID() });
  const customerId = crypto.randomUUID();
  const agentId = crypto.randomUUID();
  const { id: walletId } = await wallet.createWallet({ userId: customerId });
  const { id: agentWalletId } = await wallet.createWallet({ userId: agentId });
  await wallet.topUp({ walletId, amount: '400.00', reference: 'seed-1' });
  const service = new PaymentService({
    wallet,
    store: new MemoryPaymentStore(),
    fees: new FeeCalculator(feeConfig),
    limits: new LimitsChecker(limitsConfig),
    billers: { get: () => ({ pay: async () => billerResult }) },
    bus: { publish: async () => {} },
    levelOf: async () => 'BASIC'
  });
  return { service, wallet, customerId, agentId, walletId, agentWalletId, payLinkWalletId: payLink.id };
}

const req = (ctx, over = {}) => ({
  customerId: ctx.customerId,
  agentId: ctx.agentId,
  billerCode: 'ElectroCo',
  fields: { meterNumber: '12345' },
  amount: '350.00',
  idempotencyKey: 'agent-1',
  ...over
});

test('FR-17: agent pays for a customer, customer is charged, agent earns 40% of the fee', async () => {
  const ctx = await setup();
  const r = await ctx.service.pay(req(ctx));
  assert.equal(r.state, 'COMPLETED');
  assert.equal((await ctx.wallet.getBalance(ctx.walletId)).available, '47.50');
  assert.equal((await ctx.wallet.getBalance(ctx.agentWalletId)).available, '1.00');
  assert.equal((await ctx.wallet.getBalance(ctx.payLinkWalletId)).available, '1.50');
});

test('without an agent no commission is paid', async () => {
  const ctx = await setup();
  await ctx.service.pay(req(ctx, { agentId: undefined }));
  assert.equal((await ctx.wallet.getBalance(ctx.agentWalletId)).available, '0.00');
  assert.equal((await ctx.wallet.getBalance(ctx.payLinkWalletId)).available, '2.50');
});

test('a failed payment pays no commission', async () => {
  const ctx = await setup({ billerResult: { status: 'FAILED', reason: 'BILLER_REFUSED' } });
  const r = await ctx.service.pay(req(ctx));
  assert.equal(r.state, 'REFUNDED');
  assert.equal((await ctx.wallet.getBalance(ctx.agentWalletId)).available, '0.00');
  assert.equal((await ctx.wallet.getBalance(ctx.walletId)).available, '400.00');
});

test('an agent without a wallet gets WALLET_NOT_FOUND and nothing is stored', async () => {
  const ctx = await setup();
  await assert.rejects(
    () => ctx.service.pay(req(ctx, { agentId: crypto.randomUUID() })),
    { code: 'WALLET_NOT_FOUND' }
  );
  assert.equal((await ctx.wallet.getBalance(ctx.walletId)).available, '400.00');
});

test('the agent id is stored on the payment', async () => {
  const ctx = await setup();
  const r = await ctx.service.pay(req(ctx));
  assert.equal((await ctx.service.store.findById(r.paymentId)).agentWalletId, ctx.agentWalletId);
});