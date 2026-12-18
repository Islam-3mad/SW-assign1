'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createElectroCoMock } = require('../../mocks/electroco-mock');
const { MockState, listen, close } = require('../../mocks/common');
const { ElectroCoV1Adapter, ElectroCoV2Adapter, build } = require('../../src/billers/adapters/electroco');
const { ConfigError } = require('../../src/shared/settings');
const { settingsFor } = require('./helpers');


async function withMock(fn, opts) {
  const state = new MockState();
  const server = createElectroCoMock(state, opts);
  const port = await listen(server);
  try { await fn(`http://127.0.0.1:${port}`, state); } finally { await close(server); }
}

test('v1: inquiry returns the bill in cents, pay succeeds and is idempotent', () => withMock(async (url, state) => {
  const a = new ElectroCoV1Adapter(url, 1000);
  assert.deepEqual(await a.inquire({ meter_number: '123' }), { found: true, amountCents: 35000, reason: null });
  assert.equal((await a.inquire({ meter_number: '000' })).reason, 'BILL_NOT_FOUND');
  const first = await a.pay('P-1', 35000, { meter_number: '123' });
  const second = await a.pay('P-1', 35000, { meter_number: '123' });
  assert.equal(first.status, 'SUCCESS');
  assert.equal(second.billerRef, first.billerRef);
  assert.equal(state.paid.size, 1);
}));

test('v1: an explicit refusal is FAILED with the biller code kept for support', () => withMock(async (url, state) => {
  state.mode = 'refuse';
  const r = await new ElectroCoV1Adapter(url, 1000).pay('P-2', 35000, { meter_number: '123' });
  assert.equal(r.status, 'FAILED');
  assert.equal(r.errorCode, 'E100');
}));

test('HARD CASE 2: a slow ElectroCo becomes UNKNOWN, and the payment is found later', () => withMock(async (url, state) => {
  state.mode = 'delay';
  state.delaySeconds = 0.4;
  const a = new ElectroCoV1Adapter(url, 100); // our timeout is shorter than the biller's answer
  const r = await a.pay('P-3', 35000, { meter_number: '123' });
  assert.equal(r.status, 'UNKNOWN');
  assert.equal(r.reason, 'TimeoutError');
  await new Promise((resolve) => setTimeout(resolve, 500)); // the biller finishes anyway
  assert.equal((await new ElectroCoV1Adapter(url, 1000).queryStatus('P-3')).status, 'SUCCESS');
}));

test('a server error or a payment the biller never saw stays UNKNOWN (never FAILED)', () => withMock(async (url, state) => {
  const a = new ElectroCoV1Adapter(url, 1000);
  assert.equal((await a.queryStatus('NOPE')).status, 'UNKNOWN');
  state.mode = 'error500';
  assert.equal((await a.pay('P-4', 35000, { meter_number: '1' })).status, 'UNKNOWN');
}));

test('v2 (change request): signed requests, piasters, camelCase fields', () => withMock(async (url, state) => {
  const a = new ElectroCoV2Adapter(url, 1000, 'dev-secret');
  assert.equal((await a.inquire({ meter_number: '123' })).amountCents, 35000);
  const r = await a.pay('P-5', 35250, { meter_number: '123' });
  assert.equal(r.status, 'SUCCESS');
  assert.equal(state.paid.get('P-5').amountCents, 35250); // exact piasters, no float drift
  assert.equal((await a.queryStatus('P-5')).status, 'SUCCESS');
}));

test('v2: a wrong secret is rejected by the biller as SIGNATURE_REJECTED', () => withMock(async (url) => {
  const r = await new ElectroCoV2Adapter(url, 1000, 'wrong').pay('P-6', 1000, { meter_number: '1' });
  assert.equal(r.status, 'FAILED');
  assert.equal(r.reason, 'SIGNATURE_REJECTED');
}));

test('config selects the version; v2 without a secret is refused at build time', () => {
  assert.ok(build(settingsFor({ electroco: 'http://x' })) instanceof ElectroCoV1Adapter);
  const v2 = settingsFor({ electroco: 'http://x' }, { billerOptions: { BILLER_ELECTROCO_API_VERSION: '2', BILLER_ELECTROCO_SECRET: 's' } });
  assert.ok(build(v2) instanceof ElectroCoV2Adapter);
  const noSecret = settingsFor({}, { billerOptions: { BILLER_ELECTROCO_API_VERSION: '2' } });
  assert.throws(() => build(noSecret), ConfigError);
});
