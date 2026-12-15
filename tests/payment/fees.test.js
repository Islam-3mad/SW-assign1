'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { FeeCalculator } = require('../../src/payment/fees');

const config = {
  fees: {
    ElectroCo: { type: 'FIXED', fee: '2.50' },
    AquaCo: { type: 'FIXED', fee: '2.50' },
    TopUpNet: { type: 'PERCENT', basisPoints: 150, min: '1.00' },
    NetCo: { type: 'TIERED', tiers: [{ upTo: '200.00', fee: '2.00' }], above: '4.00' }
  },
  agentCommissionPercent: 40,
  promotion: { billerCode: 'AquaCo', startDate: '2026-12-10', endDate: '2026-12-20' }
};

const calc = new FeeCalculator(config);
const NOON = (day) => new Date(`2026-12-${day}T12:00:00Z`);

test('fixed fee: electricity 350.00 -> fee 2.50, total 352.50', () => {
  const r = calc.calculate({ billerCode: 'ElectroCo', amount: '350.00', at: NOON('01') });
  assert.equal(r.fee, '2.50');
  assert.equal(r.total, '352.50');
});

test('percentage fee: 1.5% of 1000.00 = 15.00', () => {
  const r = calc.calculate({ billerCode: 'TopUpNet', amount: '1000.00', at: NOON('01') });
  assert.equal(r.fee, '15.00');
});

test('percentage fee: 1.5% of 100.00 = 1.50', () => {
  const r = calc.calculate({ billerCode: 'TopUpNet', amount: '100.00', at: NOON('01') });
  assert.equal(r.fee, '1.50');
});

test('percentage fee never goes below the 1.00 minimum', () => {
  const r = calc.calculate({ billerCode: 'TopUpNet', amount: '10.00', at: NOON('01') });
  assert.equal(r.fee, '1.00');
});

test('tiered fee: 200.00 pays 2.00, 200.01 pays 4.00', () => {
  assert.equal(calc.calculate({ billerCode: 'NetCo', amount: '200.00', at: NOON('01') }).fee, '2.00');
  assert.equal(calc.calculate({ billerCode: 'NetCo', amount: '200.01', at: NOON('01') }).fee, '4.00');
});

test('promotion: fee is 0 for the chosen biller inside the period (inclusive)', () => {
  assert.equal(calc.calculate({ billerCode: 'AquaCo', amount: '100.00', at: NOON('10') }).fee, '0.00');
  assert.equal(calc.calculate({ billerCode: 'AquaCo', amount: '100.00', at: NOON('20') }).fee, '0.00');
});

test('promotion: no effect before, after, or on another biller', () => {
  assert.equal(calc.calculate({ billerCode: 'AquaCo', amount: '100.00', at: NOON('09') }).fee, '2.50');
  assert.equal(calc.calculate({ billerCode: 'AquaCo', amount: '100.00', at: NOON('21') }).fee, '2.50');
  assert.equal(calc.calculate({ billerCode: 'ElectroCo', amount: '100.00', at: NOON('15') }).fee, '2.50');
});

test('commission: 40% of the fee when an agent is involved', () => {
  const r = calc.calculate({ billerCode: 'ElectroCo', amount: '350.00', at: NOON('01'), hasAgent: true });
  assert.equal(r.commission, '1.00');
  const m = calc.calculate({ billerCode: 'TopUpNet', amount: '1000.00', at: NOON('01'), hasAgent: true });
  assert.equal(m.commission, '6.00');
});

test('commission is 0.00 without an agent, or when the fee is 0 (promotion)', () => {
  assert.equal(calc.calculate({ billerCode: 'ElectroCo', amount: '350.00', at: NOON('01') }).commission, '0.00');
  const promo = calc.calculate({ billerCode: 'AquaCo', amount: '100.00', at: NOON('15'), hasAgent: true });
  assert.equal(promo.commission, '0.00');
});

test('commission never exceeds the fee (wallet contract: commission <= fee)', () => {
  const r = calc.calculate({ billerCode: 'TopUpNet', amount: '33.33', at: NOON('01'), hasAgent: true });
  assert.ok(Number(r.commission) <= Number(r.fee));
});

test('unknown biller -> UNKNOWN_BILLER', () => {
  assert.throws(
    () => calc.calculate({ billerCode: 'Nope', amount: '10.00', at: NOON('01') }),
    { code: 'UNKNOWN_BILLER' }
  );
});

test('invalid amount is rejected with INVALID_AMOUNT (reuses wallet money rules)', () => {
  assert.throws(
    () => calc.calculate({ billerCode: 'ElectroCo', amount: '10.001', at: NOON('01') }),
    { code: 'INVALID_AMOUNT' }
  );
});