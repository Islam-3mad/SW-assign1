'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAquaCoMock } = require('../../mocks/aquaco-mock');
const { MockState, listen, close } = require('../../mocks/common');
const { AquaCoAdapter } = require('../../src/billers/adapters/aquaco');
const xml = require('../../src/billers/xml');

async function withMock(fn) {
  const state = new MockState();
  const server = createAquaCoMock(state);
  const port = await listen(server);
  try { await fn(new AquaCoAdapter(`http://127.0.0.1:${port}`, 1000), state); } finally { await close(server); }
}

test('inquiry parses the XML bill; an unknown account gets a clear reason', () => withMock(async (a) => {
  assert.equal((await a.inquire({ account_number: '55' })).amountCents, 12050);
  assert.equal((await a.inquire({ account_number: '000' })).reason, 'ACCOUNT_NOT_FOUND');
  assert.equal((await a.inquire({})).reason, 'MISSING_FIELD:account_number');
}));

test('HARD CASE 3: AquaCo refuses an amount above the bill -> FAILED with a clear reason', () => withMock(async (a, state) => {
  const r = await a.pay('W-1', 20000, { account_number: '55' });
  assert.equal(r.status, 'FAILED');
  assert.equal(r.errorCode, '4021');
  assert.equal(r.reason, 'AMOUNT_EXCEEDS_BILL');
  assert.equal(state.paid.size, 0);
}));

test('a refusal code and a valid payment are told apart; pay is idempotent', () => withMock(async (a, state) => {
  state.mode = 'refuse';
  assert.equal((await a.pay('W-2', 5000, { account_number: '55' })).reason, 'BILLER_REFUSED');
  state.mode = 'success';
  const one = await a.pay('W-3', 12050, { account_number: '55' });
  const two = await a.pay('W-3', 12050, { account_number: '55' });
  assert.equal(one.status, 'SUCCESS');
  assert.equal(two.billerRef, one.billerRef);
}));

test('unreadable answers and timeouts are UNKNOWN, never FAILED', async () => {
  const slow = new AquaCoAdapter('http://127.0.0.1:1', 200); // nothing listens there
  assert.equal((await slow.pay('W-4', 5000, { account_number: '1' })).status, 'UNKNOWN');
  assert.equal(xml.parse('not xml'), null);
});

test('the XML helper escapes special characters', () => {
  assert.equal(xml.parse(xml.build('A', { B: 'x & <y>' })).get('B'), 'x & <y>');
});
