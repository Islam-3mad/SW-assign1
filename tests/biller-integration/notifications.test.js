'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { NotificationService, NotificationObserver } = require('../../src/notifications/service');
const { ConsoleProvider, UnavailableProvider } = require('../../src/notifications/providers');
const { InMemoryEventBus } = require('../../src/shared/bus');
const { createEvent, TYPES } = require('../../src/shared/events');
const { memoryLogger } = require('./helpers');

const quiet = { log() {} };
const contacts = { getContact: async (id) => (id === 'none' ? null : { phone: '+201000000000', pushToken: 'tok-1', email: null }) };
const completed = (extra = {}) => createEvent(TYPES.PAYMENT_COMPLETED, { paymentRef: 'P-1', customerId: 'c1', biller: 'electroco', amount: '350.00', ...extra });
const failed = (reason) => createEvent(TYPES.PAYMENT_FAILED, { paymentRef: 'P-2', customerId: 'c1', biller: 'aquaco', amount: '120.50', reason });

function make(providers, extra = {}) {
  const sleeps = [];
  const logger = memoryLogger();
  const service = new NotificationService({ providers, contacts, sleeper: async (ms) => sleeps.push(ms), retryDelayMs: 5, logger, ...extra });
  return { service, sleeps, logger };
}

test('FR-22: on completion the customer gets an SMS and a push message', async () => {
  const sms = new ConsoleProvider('sms', quiet);
  const push = new ConsoleProvider('push', quiet);
  const { service } = make({ sms, push });
  await service.handle(completed());
  assert.match(sms.sent[0].body, /350.00 EGP to electroco was successful/);
  assert.equal(push.sent.length, 1);
  assert.deepEqual(service.deliveryLog.records.map((r) => [r.channel, r.status, r.attempts]), [['sms', 'delivered', 1], ['push', 'delivered', 1]]);
});

test('FR-22 / hard case 3: a failure SMS carries a clear, mapped reason', async () => {
  const sms = new ConsoleProvider('sms', quiet);
  await make({ sms }).service.handle(failed('AMOUNT_EXCEEDS_BILL'));
  assert.match(sms.sent[0].body, /failed because the amount is higher than the bill/);
  assert.match(sms.sent[0].body, /money is back in your wallet/);
});

test('HARD CASE 5: SMS provider down -> payment still completes; SMS retried 3 times (4 attempts) then marked undelivered', async () => {
  const sms = new UnavailableProvider('sms');
  const push = new ConsoleProvider('push', quiet);
  const bus = new InMemoryEventBus(memoryLogger());
  const { service, sleeps } = make({ sms, push });
  new NotificationObserver(service).attach(bus);
  await assert.doesNotReject(bus.publish(completed())); // publishing the payment event never fails because of SMS
  assert.equal(sms.calls, 4);                            // 1 first attempt + 3 retries
  assert.equal(sleeps.length, 3);
  const smsRecord = service.deliveryLog.records.find((r) => r.channel === 'sms');
  assert.equal(smsRecord.status, 'undelivered');
  assert.equal(smsRecord.attempts, 4);
  assert.equal(push.sent.length, 1);                     // other channels are unaffected
});

test('a provider that recovers on the 3rd attempt ends as delivered with attempts=3', async () => {
  let calls = 0;
  const flaky = { send: async () => { calls += 1; if (calls < 3) throw new Error('503'); } };
  const { service } = make({ sms: flaky });
  await service.handle(completed());
  assert.deepEqual(service.deliveryLog.records.map((r) => [r.status, r.attempts]), [['delivered', 3]]);
});

test('a redelivered event does not send a second message', async () => {
  const sms = new ConsoleProvider('sms', quiet);
  const { service } = make({ sms });
  await service.handle(completed());
  await service.handle(completed());
  assert.equal(sms.sent.length, 1);
});

test('no contact, or an event type nobody notifies about, sends nothing and does not throw', async () => {
  const sms = new ConsoleProvider('sms', quiet);
  const { service, logger } = make({ sms });
  await service.handle(completed({ customerId: 'none' }));
  await service.handle(createEvent(TYPES.PAYMENT_UNKNOWN, { paymentRef: 'P-3', customerId: 'c1', biller: 'electroco', amount: '1.00' }));
  assert.equal(sms.sent.length, 0);
  assert.ok(logger.lines.some((l) => l.level === 'warn'));
});
