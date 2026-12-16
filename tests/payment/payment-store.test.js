'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { MemoryPaymentStore } = require('../../src/payment/stores/memory-store');

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const W = '33333333-3333-4333-8333-333333333333';
const C = '44444444-4444-4444-8444-444444444444';

function sample(over = {}) {
  return {
    id: P1,
    idempotencyKey: 'key-1',
    customerId: C,
    walletId: W,
    biller: 'ElectroCo',
    amount: '350.00',
    fee: '2.50',
    commission: '0.00',
    agentWalletId: null,
    state: 'INITIATED',
    ...over
  };
}

test('create stores a payment and findById returns it', async () => {
  const store = new MemoryPaymentStore();
  const r = await store.create(sample());
  assert.equal(r.created, true);
  const found = await store.findById(P1);
  assert.equal(found.state, 'INITIATED');
  assert.equal(found.amount, '350.00');
});

test('same customer + same idempotency key returns the first payment, creates nothing new', async () => {
  const store = new MemoryPaymentStore();
  await store.create(sample());
  const r = await store.create(sample({ id: P2 }));
  assert.equal(r.created, false);
  assert.equal(r.payment.id, P1);
  assert.equal((await store.listAll()).length, 1);
});

test('10 concurrent creates with the same key create exactly one payment', async () => {
  const store = new MemoryPaymentStore();
  const ids = Array.from({ length: 10 }, (_, i) => `00000000-0000-4000-8000-00000000000${i}`);
  const results = await Promise.all(ids.map((id) => store.create(sample({ id }))));
  assert.equal(results.filter((x) => x.created).length, 1);
  assert.equal((await store.listAll()).length, 1);
});

test('the same key from a different customer is a different payment', async () => {
  const store = new MemoryPaymentStore();
  await store.create(sample());
  const r = await store.create(sample({ id: P2, customerId: '55555555-5555-4555-8555-555555555555' }));
  assert.equal(r.created, true);
});

test('findByIdempotency finds by customer and key', async () => {
  const store = new MemoryPaymentStore();
  await store.create(sample());
  assert.equal((await store.findByIdempotency(C, 'key-1')).id, P1);
  assert.equal(await store.findByIdempotency(C, 'other'), null);
});

test('findById returns null for an unknown payment', async () => {
  const store = new MemoryPaymentStore();
  assert.equal(await store.findById(P1), null);
});

test('transition succeeds when the current state matches', async () => {
  const store = new MemoryPaymentStore();
  await store.create(sample());
  const r = await store.transition(P1, 'INITIATED', 'FUNDS_HELD', 'funds held');
  assert.equal(r.changed, true);
  assert.equal(r.payment.state, 'FUNDS_HELD');
});

test('transition is refused when the current state is not the expected one', async () => {
  const store = new MemoryPaymentStore();
  await store.create(sample());
  const r = await store.transition(P1, 'FUNDS_HELD', 'SENT_TO_BILLER');
  assert.equal(r.changed, false);
  assert.equal(r.payment.state, 'INITIATED');
});

test('two simultaneous transitions from the same state: exactly one wins', async () => {
  const store = new MemoryPaymentStore();
  await store.create(sample({ state: 'UNKNOWN' }));
  const results = await Promise.all([
    store.transition(P1, 'UNKNOWN', 'COMPLETED'),
    store.transition(P1, 'UNKNOWN', 'FAILED')
  ]);
  assert.equal(results.filter((r) => r.changed).length, 1);
});

test('every transition is written to the payment history', async () => {
  const store = new MemoryPaymentStore();
  await store.create(sample());
  await store.transition(P1, 'INITIATED', 'FUNDS_HELD', 'funds held');
  await store.transition(P1, 'FUNDS_HELD', 'SENT_TO_BILLER', 'sent');
  const history = await store.getHistory(P1);
  assert.deepEqual(history.map((h) => h.to), ['INITIATED', 'FUNDS_HELD', 'SENT_TO_BILLER']);
  assert.equal(history[1].reason, 'funds held');
});

test('listByState returns only payments in that state', async () => {
  const store = new MemoryPaymentStore();
  await store.create(sample());
  await store.create(sample({ id: P2, idempotencyKey: 'key-2', state: 'UNKNOWN' }));
  const unknown = await store.listByState('UNKNOWN');
  assert.equal(unknown.length, 1);
  assert.equal(unknown[0].id, P2);
});

test('sumSpentToday adds the amounts of the customer payments that count, not the fees', async () => {
  const store = new MemoryPaymentStore();
  const day = new Date('2026-12-16T10:00:00Z');
  await store.create(sample({ state: 'COMPLETED', createdAt: day }));
  await store.create(sample({ id: P2, idempotencyKey: 'key-2', amount: '100.00', state: 'FUNDS_HELD', createdAt: day }));
  await store.create(sample({ id: '66666666-6666-4666-8666-666666666666', idempotencyKey: 'key-3', amount: '999.00', state: 'REJECTED', createdAt: day }));
  const spent = await store.sumSpentToday(C, '2026-12-16');
  assert.equal(spent, '450.00');
});