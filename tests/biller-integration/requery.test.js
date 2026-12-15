'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { RequeryScheduler } = require('../../src/billers/requery');
const { createEvent, TYPES } = require('../../src/shared/events');
const { STATUS, billerResult, unknown } = require('../../src/billers/contract');
const { FakePayments, memoryLogger } = require('./helpers');

const T0 = Date.parse('2026-12-01T10:00:00Z');
const unknownEvent = () => createEvent(TYPES.PAYMENT_UNKNOWN, { paymentRef: 'P-1', customerId: 'c1', biller: 'electroco', amount: '350.00', occurredAt: new Date(T0).toISOString() });

function make(answers, payments = new FakePayments()) {
  const clock = { t: T0 };
  const calls = [];
  const factory = { get: () => ({ queryStatus: async (ref) => { calls.push(ref); return answers.shift(); } }) };
  const exhausted = [];
  const scheduler = new RequeryScheduler({
    factory, payments, delaysSeconds: [60, 300, 900], now: () => clock.t, onExhausted: (c) => exhausted.push(c), logger: memoryLogger()
  });
  return { scheduler, clock, calls, payments, exhausted };
}

test('nothing is queried before the first delay; the first re-query is due after 1 minute', async () => {
  const { scheduler, clock, calls } = make([billerResult(STATUS.SUCCESS)]);
  scheduler.onPaymentUnknown(unknownEvent());
  assert.equal(await scheduler.runDue(), 0);
  clock.t = T0 + 60000;
  assert.equal(await scheduler.runDue(), 1);
  assert.equal(calls.length, 1);
});

test('a SUCCESS or FAILED answer is passed to the payment service and scheduling stops', async () => {
  const { scheduler, clock, payments } = make([billerResult(STATUS.SUCCESS, { billerRef: 'X' })]);
  scheduler.onPaymentUnknown(unknownEvent());
  clock.t = T0 + 60000;
  await scheduler.runDue();
  assert.deepEqual(payments.applied, [{ paymentRef: 'P-1', status: 'SUCCESS', reason: null, source: 'requery' }]);
  assert.equal(scheduler.pending().length, 0);
});

test('still unknown: re-queried at 1, 5 and 15 minutes, then it waits for reconciliation and is NEVER applied', async () => {
  const { scheduler, clock, calls, payments, exhausted } = make([unknown('NO_ANSWER', 'x'), unknown('NO_ANSWER', 'x'), unknown('NO_ANSWER', 'x')]);
  scheduler.onPaymentUnknown(unknownEvent());
  for (const minutes of [1, 5, 15]) {
    clock.t = T0 + minutes * 60000;
    await scheduler.runDue();
  }
  assert.equal(calls.length, 3);
  assert.equal(payments.applied.length, 0); // no refund / no state change from a re-query that learned nothing
  assert.equal(exhausted.length, 1);
  assert.equal(scheduler.pending().length, 0);
});

test('if applying the result fails, the command is retried instead of lost', async () => {
  const payments = new FakePayments();
  const { scheduler, clock } = make([billerResult(STATUS.SUCCESS), billerResult(STATUS.SUCCESS)], payments);
  scheduler.onPaymentUnknown(unknownEvent());
  clock.t = T0 + 60000;
  payments.failNext = true;
  await scheduler.runDue();
  assert.equal(scheduler.pending().length, 1);
  clock.t += 30000;
  assert.equal(await scheduler.runDue(), 1);
});

test('after a restart the queue is rebuilt from payments that are still Unknown', async () => {
  const payments = new FakePayments({ unknown: [{ paymentRef: 'P-9', biller: 'aquaco', unknownSince: T0 }] });
  const { scheduler, clock } = make([], payments);
  clock.t = T0 + 400000; // 6+ minutes later: the 1 and 5 minute slots already passed
  assert.equal(await scheduler.recover(), 1);
  assert.equal(scheduler.pending()[0].attempt, 2);
});
