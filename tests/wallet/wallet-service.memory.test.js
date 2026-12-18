'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { WalletService, MemoryStore } = require('../../src/wallet');
const { defineWalletServiceContract } = require('./contract');

async function createMemoryEnv(storeOptions) {
  const store = new MemoryStore(storeOptions);
  const systemActorId = crypto.randomUUID();
  const payLinkWallet = await store.createWallet({
    id: crypto.randomUUID(), userId: crypto.randomUUID(), currency: 'EGP'
  });
  const serviceFor = (s) => new WalletService({ store: s, payLinkWalletId: payLinkWallet.id, systemActorId });
  const service = serviceFor(store);
  return {
    store,
    service,
    serviceFor,
    systemActorId,
    payLinkWalletId: payLinkWallet.id,
    async newWallet() {
      return (await service.createWallet({ userId: crypto.randomUUID() })).id;
    },
    async close() {}
  };
}

defineWalletServiceContract('MemoryStore', () => createMemoryEnv());

test('negative control: without row locking the concurrency scenario DOES overdraw', async () => {
  // Proves the concurrency test above is able to detect a missing lock.
  const env = await createMemoryEnv({ unsafeNoLock: true });
  const w = await env.newWallet();
  await env.service.topUp({ walletId: w, amount: '400.00', reference: 'seed' });
  const results = await Promise.allSettled([
    env.service.hold({ walletId: w, paymentId: crypto.randomUUID(), amount: '352.50' }),
    env.service.hold({ walletId: w, paymentId: crypto.randomUUID(), amount: '352.50' })
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 2);
  assert.equal((await env.service.getBalance(w)).available, '-305.00');
});

test('MemoryStore enforces the same once-per-payment rule as the SQL unique index', async () => {
  const env = await createMemoryEnv();
  const w = await env.newWallet();
  const paymentId = crypto.randomUUID();
  const spec = {
    id: crypto.randomUUID(), walletId: w, paymentId, reference: null, amountCents: 100,
    bucket: 'HELD', entryType: 'CHARGE', reason: 'x', createdAt: new Date()
  };
  await env.store.transaction([w], (tx) => tx.addEntry(spec));
  await assert.rejects(
    env.store.transaction([w], (tx) => tx.addEntry({ ...spec, id: crypto.randomUUID() })),
    (err) => err.code === 'DUPLICATE_OPERATION');
});
