'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../../src/payment/rules.json');
const { FeeCalculator } = require('../../src/payment/fees');

const calc = new FeeCalculator(rules);
const at = new Date('2026-12-01T12:00:00Z');

test('rules.json: electricity and water are fixed 2.50', () => {
  assert.equal(calc.calculate({ billerCode: 'electroco', amount: '350.00', at }).fee, '2.50');
  assert.equal(calc.calculate({ billerCode: 'aquaco', amount: '350.00', at }).fee, '2.50');
});

test('rules.json: mobile top-up is 1.5% with a 1.00 minimum', () => {
  assert.equal(calc.calculate({ billerCode: 'topupnet', amount: '1000.00', at }).fee, '15.00');
  assert.equal(calc.calculate({ billerCode: 'topupnet', amount: '10.00', at }).fee, '1.00');
});

test('rules.json: internet is tiered 2.00 up to 200.00, 4.00 above', () => {
  assert.equal(calc.calculate({ billerCode: 'netco', amount: '200.00', at }).fee, '2.00');
  assert.equal(calc.calculate({ billerCode: 'netco', amount: '200.01', at }).fee, '4.00');
});

test('rules.json: agent commission is 40% of the fee', () => {
  assert.equal(calc.calculate({ billerCode: 'electroco', amount: '350.00', at, hasAgent: true }).commission, '1.00');
});