'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { MemoryPaymentStore } = require('../../src/payment/stores/memory-store');
const { createPort } = require('../../src/payment/port');

const P = '11111111-1111-4111-8111-111111111111';
const base = {
  id: P, idempotencyKey: 'k', customerId: 'c', walletId: 'w',
  biller: 'ElectroCo', amount: '350.00', fee: '2.50', commission: '0.00', state: 'UNKNOWN'
};

test('listUnknown returns paymentRef, biller and unknownSince in epoch ms', async () => {
  const store = new MemoryPaymentStore();
  await store.create(base);
  const port = createPort({ service: {}, store });
  const [u] = await port.listUnknown();
  assert.equal(u.paymentRef, P);
  assert.equal(u.biller, 'ElectroCo');
  assert.equal(typeof u.unknownSince, 'number');
});

test('listForSettlement returns amountCents and state for the biller and day', async () => {
  const store = new MemoryPaymentStore();
  await store.create(base);
  const port = createPort({ service: {}, store });
  const day = new Date().toISOString().slice(0, 10);
  const list = await port.listForSettlement('electroco', day);
  assert.deepEqual(list, [{ paymentRef: P, biller: 'ElectroCo', amountCents: 35000, state: 'UNKNOWN' }]);
  assert.deepEqual(await port.listForSettlement('aquaco', day), []);
});

test('applyBillerResult delegates to the service', async () => {
  const calls = [];
  const port = createPort({ service: { applyBillerResult: async (...a) => calls.push(a) }, store: new MemoryPaymentStore() });
  await port.applyBillerResult(P, { status: 'SUCCESS' }, 'callback');
  assert.deepEqual(calls, [[P, { status: 'SUCCESS' }, 'callback']]);
});