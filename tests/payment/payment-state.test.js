'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PaymentState, STATES, stateOf } = require('../../src/payment/payment-state');

const ALLOWED = [
  ['INITIATED', 'FUNDS_HELD'],
  ['INITIATED', 'REJECTED'],
  ['FUNDS_HELD', 'SENT_TO_BILLER'],
  ['SENT_TO_BILLER', 'COMPLETED'],
  ['SENT_TO_BILLER', 'FAILED'],
  ['SENT_TO_BILLER', 'UNKNOWN'],
  ['UNKNOWN', 'COMPLETED'],
  ['UNKNOWN', 'FAILED'],
  ['FAILED', 'REFUNDED']
];

const FINAL = ['COMPLETED', 'REJECTED', 'REFUNDED'];

test('there are exactly 8 states', () => {
  assert.equal(Object.keys(STATES).length, 8);
});

for (const [from, to] of ALLOWED) {
  test(`allowed: ${from} -> ${to}`, () => {
    const next = stateOf(from).transitionTo(to);
    assert.equal(next.name, to);
  });
}

test('every transition that is not in the allowed list is refused with INVALID_TRANSITION', () => {
  const names = Object.keys(STATES);
  const allowed = new Set(ALLOWED.map(([f, t]) => `${f}>${t}`));
  let checked = 0;
  for (const from of names) {
    for (const to of names) {
      if (allowed.has(`${from}>${to}`)) {
        continue;
      }
      assert.throws(
        () => stateOf(from).transitionTo(to),
        { code: 'INVALID_TRANSITION' },
        `${from} -> ${to} should be refused`
      );
      checked += 1;
    }
  }
  assert.equal(checked, 64 - ALLOWED.length);
});

for (const name of FINAL) {
  test(`${name} is final: no way out`, () => {
    assert.equal(stateOf(name).isFinal, true);
    for (const to of Object.keys(STATES)) {
      assert.throws(() => stateOf(name).transitionTo(to), { code: 'INVALID_TRANSITION' });
    }
  });
}

test('Unknown is not final and can never go to Refunded directly', () => {
  assert.equal(stateOf('UNKNOWN').isFinal, false);
  assert.throws(() => stateOf('UNKNOWN').transitionTo('REFUNDED'), { code: 'INVALID_TRANSITION' });
});

test('the error carries from and to', () => {
  try {
    stateOf('COMPLETED').transitionTo('FAILED');
    assert.fail('should have thrown');
  } catch (err) {
    assert.equal(err.details.from, 'COMPLETED');
    assert.equal(err.details.to, 'FAILED');
  }
});

test('unknown state name is rejected with INVALID_STATE', () => {
  assert.throws(() => stateOf('NOPE'), { code: 'INVALID_STATE' });
  assert.throws(() => stateOf('INITIATED').transitionTo('NOPE'), { code: 'INVALID_STATE' });
});

test('PaymentState is the shared base class', () => {
  assert.ok(stateOf('INITIATED') instanceof PaymentState);
});