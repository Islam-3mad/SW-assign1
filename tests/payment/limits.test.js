'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { LimitsChecker } = require('../../src/payment/limits');

const config = {
  minPayment: '5.00',
  maxPayment: '10000.00',
  dailyLimit: { BASIC: '5000.00', VERIFIED: '30000.00' }
};

const limits = new LimitsChecker(config);

test('amount inside the limits passes', () => {
  assert.doesNotThrow(() => limits.check({ amount: '350.00', level: 'BASIC', spentToday: '0.00' }));
});

test('minimum 5.00 passes, 4.99 is rejected with BELOW_MINIMUM', () => {
  assert.doesNotThrow(() => limits.check({ amount: '5.00', level: 'BASIC', spentToday: '0.00' }));
  assert.throws(
    () => limits.check({ amount: '4.99', level: 'BASIC', spentToday: '0.00' }),
    { code: 'BELOW_MINIMUM' }
  );
});

test('maximum 10000.00 passes for verified, 10000.01 is rejected with ABOVE_MAXIMUM', () => {
  assert.doesNotThrow(() => limits.check({ amount: '10000.00', level: 'VERIFIED', spentToday: '0.00' }));
  assert.throws(
    () => limits.check({ amount: '10000.01', level: 'VERIFIED', spentToday: '0.00' }),
    { code: 'ABOVE_MAXIMUM' }
  );
});

test('basic account: reaching exactly 5000.00 today passes, one cent more is DAILY_LIMIT_EXCEEDED', () => {
  assert.doesNotThrow(() => limits.check({ amount: '1000.00', level: 'BASIC', spentToday: '4000.00' }));
  assert.throws(
    () => limits.check({ amount: '1000.01', level: 'BASIC', spentToday: '4000.00' }),
    { code: 'DAILY_LIMIT_EXCEEDED' }
  );
});

test('verified account has the higher 30000.00 daily limit', () => {
  assert.doesNotThrow(() => limits.check({ amount: '5000.00', level: 'VERIFIED', spentToday: '25000.00' }));
  assert.throws(
    () => limits.check({ amount: '5000.01', level: 'VERIFIED', spentToday: '25000.00' }),
    { code: 'DAILY_LIMIT_EXCEEDED' }
  );
});

test('rejection carries a clear reason and the numbers involved', () => {
  try {
    limits.check({ amount: '2000.00', level: 'BASIC', spentToday: '4000.00' });
    assert.fail('should have thrown');
  } catch (err) {
    assert.equal(err.code, 'DAILY_LIMIT_EXCEEDED');
    assert.match(err.message, /daily limit/i);
    assert.equal(err.details.limit, '5000.00');
    assert.equal(err.details.remaining, '1000.00');
  }
});

test('unknown verification level is rejected with INVALID_LEVEL', () => {
  assert.throws(
    () => limits.check({ amount: '100.00', level: 'GOLD', spentToday: '0.00' }),
    { code: 'INVALID_LEVEL' }
  );
});

test('invalid amount is rejected with INVALID_AMOUNT', () => {
  assert.throws(
    () => limits.check({ amount: '10.001', level: 'BASIC', spentToday: '0.00' }),
    { code: 'INVALID_AMOUNT' }
  );
});