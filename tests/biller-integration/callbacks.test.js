'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { BillerFactory } = require('../../src/billers/factory');
const { CallbackHandler, MemoryCallbackLog, OUTCOME } = require('../../src/billers/callbacks');
const { createCallbackRouter } = require('../../src/billers/callback-router');
const { FakePayments, settingsFor, memoryLogger } = require('./helpers');

function setup(extraOptions = {}) {
  const settings = settingsFor({}, { billerOptions: extraOptions });
  const payments = new FakePayments();
  const logger = memoryLogger();
  const handler = new CallbackHandler({ factory: new BillerFactory(settings), payments, callbackLog: new MemoryCallbackLog(), logger });
  return { settings, payments, logger, handler };
}

test('HARD CASE 6: TopUpNet calls back twice with success -> completes once, second ignored and logged', async () => {
  const { handler, payments, logger } = setup();
  const payload = { reference: 'T-1', topup_id: 'TU-1', status: 'success' };
  assert.equal(await handler.handle('topupnet', payload), OUTCOME.APPLIED);
  assert.equal(await handler.handle('topupnet', payload), OUTCOME.DUPLICATE);
  assert.deepEqual(payments.applied.map((a) => [a.paymentRef, a.status, a.source]), [['T-1', 'SUCCESS', 'callback']]);
  assert.ok(logger.lines.some((l) => l.level === 'warn' && l.message.includes('duplicate callback ignored')));
});

test('a failed callback maps to FAILED; malformed or unknown-biller callbacks are INVALID and apply nothing', async () => {
  const { handler, payments } = setup();
  assert.equal(await handler.handle('topupnet', { reference: 'T-2', status: 'failed', error_code: 'T500' }), OUTCOME.APPLIED);
  assert.equal(payments.applied[0].status, 'FAILED');
  assert.equal(await handler.handle('topupnet', { status: 'success' }), OUTCOME.INVALID);
  assert.equal(await handler.handle('topupnet', { reference: 'T-3', status: 'maybe' }), OUTCOME.INVALID);
  assert.equal(await handler.handle('nosuchbiller', {}), OUTCOME.INVALID);
  assert.equal(await handler.handle('electroco', { reference: 'x', status: 'success' }), OUTCOME.INVALID); // no callbacks there
  assert.equal(payments.applied.length, 1);
});

test('if the payment service fails, the callback is NOT marked as seen, so the biller retry gets through', async () => {
  const { handler, payments } = setup();
  const payload = { reference: 'T-4', status: 'success' };
  payments.failNext = true;
  await assert.rejects(handler.handle('topupnet', payload));
  assert.equal(await handler.handle('topupnet', payload), OUTCOME.APPLIED);
});

async function withApp(options, fn) {
  const { settings, handler, payments } = setup(options);
  const app = express();
  app.use('/callbacks', createCallbackRouter({ handler, settings }));
  const server = app.listen(0);
  try { await fn(`http://127.0.0.1:${server.address().port}/callbacks/topupnet`, payments); } finally { server.close(); }
}
const post = (url, body, headers = {}) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('HTTP route: 200 applied, 200 duplicate, 400 invalid', () => withApp({}, async (url, payments) => {
  const body = { reference: 'T-5', status: 'success' };
  assert.deepEqual(await (await post(url, body)).json(), { outcome: 'applied' });
  assert.deepEqual(await (await post(url, body)).json(), { outcome: 'duplicate' });
  assert.equal((await post(url, { nonsense: true })).status, 400);
  assert.equal(payments.applied.length, 1);
}));

test('HTTP route: when a callback token is configured, a missing or wrong token gets 401 and applies nothing', () =>
  withApp({ BILLER_TOPUPNET_CALLBACK_TOKEN: 's3cret' }, async (url, payments) => {
    const body = { reference: 'T-6', status: 'success' };
    assert.equal((await post(url, body)).status, 401);
    assert.equal((await post(url, body, { 'X-Callback-Token': 'nope' })).status, 401);
    assert.equal((await post(url, body, { 'X-Callback-Token': 's3cret' })).status, 200);
    assert.equal(payments.applied.length, 1);
  }));
