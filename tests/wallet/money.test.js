'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { money } = require('../../src/wallet');

const { toCents, toPositiveCents, formatCents, fromDecimalString } = money;

test('toCents parses exact decimals (NFR-07)', () => {
  assert.equal(toCents('352.50'), 35250);
  assert.equal(toCents('2.5'), 250);
  assert.equal(toCents('0.10'), 10);
  assert.equal(toCents('5'), 500);
  assert.equal(toCents(352.5), 35250);
  assert.equal(toCents('  1.00 '), 100);
  assert.equal(toCents('0'), 0);
});

test('toCents rejects floats with float noise, 3 decimals, negatives and junk', () => {
  for (const bad of ['10.001', '-1', '-0.50', 'abc', '1e3', '', ' ', '1,5', '.5', '5.', null, undefined, NaN,
    Infinity, 0.1 + 0.2, {}, [], true, '1234567890123']) {
    assert.throws(() => toCents(bad), (err) => err.code === 'INVALID_AMOUNT', `should reject ${String(bad)}`);
  }
});

test('toPositiveCents rejects zero', () => {
  assert.throws(() => toPositiveCents('0.00'), (err) => err.code === 'INVALID_AMOUNT');
  assert.equal(toPositiveCents('0.01'), 1);
});

test('formatCents always prints 2 decimals and keeps the sign', () => {
  assert.equal(formatCents(35250), '352.50');
  assert.equal(formatCents(5), '0.05');
  assert.equal(formatCents(0), '0.00');
  assert.equal(formatCents(-35250), '-352.50');
  assert.equal(formatCents(-5), '-0.05');
});

test('fromDecimalString parses database numerics, signed', () => {
  assert.equal(fromDecimalString('352.50'), 35250);
  assert.equal(fromDecimalString('-352.50'), -35250);
  assert.equal(fromDecimalString('0.00'), 0);
  assert.equal(Object.is(fromDecimalString('-0.00'), 0), true);
  assert.equal(fromDecimalString('7'), 700);
});

test('0.10 + 0.20 is exactly 0.30 in cents (the float trap)', () => {
  assert.equal(formatCents(toCents('0.10') + toCents('0.20')), '0.30');
});
