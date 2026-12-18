'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createTopUpNetMock, TopUpState } = require('../../mocks/topupnet-mock');
const { listen, close } = require('../../mocks/common');
const { BillerFactory } = require('../../src/billers/factory');
const { CallbackHandler, MemoryCallbackLog } = require('../../src/billers/callbacks');
const { createCallbackRouter } = require('../../src/billers/callback-router');
const { buildWorker } = require('../../src/worker');
const { InMemoryEventBus } = require('../../src/shared/bus');
const { createEvent, TYPES } = require('../../src/shared/events');
const { ConsoleProvider } = require('../../src/notifications/providers');
const { createSettings } = require('../../src/shared/settings');
const { FakePayments, memoryLogger } = require('./helpers');

test('HARD CASE 6 end to end: the real TopUpNet mock sends the success callback twice; the payment completes once', async () => {
  const state = new TopUpState({ mode: 'duplicate', callbackDelayMs: 20, callbackToken: 'tok' });
  const mock = createTopUpNetMock(state);
  const mockPort = await listen(mock);
  const payments = new FakePayments();
  const app = express();
  const holder = {};
  app.use('/callbacks', (req, res, next) => holder.router(req, res, next));
  const appServer = app.listen(0);
  const settings = createSettings({
    timeoutMs: 1000,
    callbackBaseUrl: `http://127.0.0.1:${appServer.address().port}`,
    billerOptions: { BILLER_TOPUPNET_URL: `http://127.0.0.1:${mockPort}`, BILLER_TOPUPNET_CALLBACK_TOKEN: 'tok' }
  });
  const handler = new CallbackHandler({ factory: new BillerFactory(settings), payments, callbackLog: new MemoryCallbackLog(), logger: memoryLogger() });
  holder.router = createCallbackRouter({ handler, settings });
  try {
    const result = await new BillerFactory(settings).get('topupnet').pay('T-9', 5000, { phone_number: '01000000000' });
    assert.equal(result.status, 'PENDING'); // "accepted" is not a result: money stays held
    for (let i = 0; i < 50 && state.callbacksSent < 2; i += 1) await new Promise((r) => setTimeout(r, 20));
    assert.equal(state.callbacksSent, 2);
    assert.deepEqual(payments.applied.map((a) => [a.paymentRef, a.status]), [['T-9', 'SUCCESS']]);
  } finally {
    appServer.close();
    await close(mock);
  }
});

test('the worker wires the bus: PaymentFailed -> SMS, PaymentUnknown -> re-query scheduled', async () => {
  const bus = new InMemoryEventBus(memoryLogger());
  const sms = new ConsoleProvider('sms', { log() {} });
  const worker = buildWorker({
    settings: createSettings({ reportDir: null }), bus, payments: new FakePayments(),
    contacts: { getContact: async () => ({ phone: '+20100' }) }, providers: { sms }, sleeper: async () => {}
  });
  await bus.publish(createEvent(TYPES.PAYMENT_FAILED, { paymentRef: 'P-1', customerId: 'c', biller: 'aquaco', amount: '10.00', reason: 'ACCOUNT_NOT_FOUND' }));
  await bus.publish(createEvent(TYPES.PAYMENT_UNKNOWN, { paymentRef: 'P-2', customerId: 'c', biller: 'electroco', amount: '10.00' }));
  assert.match(sms.sent[0].body, /account number was not found/);
  assert.equal(worker.scheduler.pending()[0].paymentRef, 'P-2');
});
