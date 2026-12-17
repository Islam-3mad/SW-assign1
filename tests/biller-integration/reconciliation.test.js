'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Reconciler, ReconciliationConsumer, parseSettlement, DIFF } = require('../../src/reconciliation/reconciler');
const { InMemoryEventBus } = require('../../src/shared/bus');
const { createEvent, TYPES } = require('../../src/shared/events');
const { FakePayments, memoryLogger } = require('./helpers');

const HEADER = 'payment_ref,amount,biller_ref,status';
const rec = (paymentRef, state, amountCents = 10000) => ({ paymentRef, biller: 'electroco', amountCents, state });
const run = (records, csv) => {
  const payments = new FakePayments({ settlement: records });
  return new Reconciler({ payments, logger: memoryLogger() }).reconcile('electroco', '2026-12-01', csv).then((report) => ({ report, payments }));
};

test('HARD CASE 7: settlement lists a payment PayLink has as Failed -> flagged for support, state untouched', async () => {
  const { report, payments } = await run([rec('P-1', 'Failed')], `${HEADER}\nP-1,100.00,EC-1,PAID\n`);
  assert.deepEqual(report.differences.map((d) => [d.type, d.paymentRef, d.paylinkState]), [[DIFF.LISTED_BUT_FAILED, 'P-1', 'Failed']]);
  assert.equal(payments.applied.length, 0); // reconciliation never moves money for a final state
});

test('a refunded payment that the biller was paid for is flagged as the worst case', async () => {
  const { report } = await run([rec('P-2', 'Refunded')], `${HEADER}\nP-2,100.00,EC-2,PAID\n`);
  assert.equal(report.differences[0].type, DIFF.LISTED_BUT_REFUNDED);
});

test('matching Completed payments are counted, not reported', async () => {
  const { report } = await run([rec('P-3', 'Completed')], `${HEADER}\nP-3,100.00,EC-3,PAID\n`);
  assert.equal(report.matched, 1);
  assert.equal(report.differences.length, 0);
});

test('Unknown + listed -> SUCCESS; Unknown + not listed -> FAILED (brief 2.5), both from "reconciliation"', async () => {
  const { report, payments } = await run([rec('P-4', 'Unknown'), rec('P-5', 'Unknown')], `${HEADER}\nP-4,100.00,EC-4,PAID\n`);
  assert.deepEqual(payments.applied.map((a) => [a.paymentRef, a.status, a.source]), [['P-4', 'SUCCESS', 'reconciliation'], ['P-5', 'FAILED', 'reconciliation']]);
  assert.equal(report.resolved.length, 2);
});

test('Completed but missing at the biller, amount mismatches and unknown payments are all flagged', async () => {
  const { report } = await run(
    [rec('P-6', 'Completed'), rec('P-7', 'Completed', 5000)],
    `${HEADER}\nP-7,50.01,EC-7,PAID\nP-8,10.00,EC-8,PAID\n`
  );
  const types = Object.fromEntries(report.differences.map((d) => [d.paymentRef, d.type]));
  assert.deepEqual(types, { 'P-6': DIFF.MISSING_AT_BILLER, 'P-7': DIFF.AMOUNT_MISMATCH, 'P-8': DIFF.UNKNOWN_TO_PAYLINK });
});

test('a duplicate row, a bad row and a missing column are handled', async () => {
  const { report } = await run([rec('P-9', 'Completed')], `${HEADER}\nP-9,100.00,EC-9,PAID\nP-9,100.00,EC-9,PAID\nP-10,abc,EC-10,PAID\n,1.00,x,PAID\n`);
  assert.equal(report.matched, 1);
  assert.equal(report.differences[0].type, DIFF.DUPLICATE_IN_FILE);
  assert.equal(report.invalidRows.length, 2);
  assert.throws(() => parseSettlement('foo,bar\n1,2\n'), /missing required columns/);
});

test('one payment that cannot be applied does not stop the run', async () => {
  const payments = new FakePayments({ settlement: [rec('P-11', 'Unknown'), rec('P-12', 'Unknown')] });
  payments.failNext = true;
  const report = await new Reconciler({ payments, logger: memoryLogger() }).reconcile('electroco', '2026-12-01', `${HEADER}\nP-11,100.00,E,PAID\nP-12,100.00,E,PAID\n`);
  assert.deepEqual(report.applyErrors, ['P-11']);
  assert.equal(report.resolved.length, 1);
});

test('event-driven entry point: SettlementFileReceived in -> CSV report on disk + ReconciliationCompleted out', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recon-'));
  const bus = new InMemoryEventBus();
  const payments = new FakePayments({ settlement: [rec('P-1', 'Failed')] });
  const consumer = new ReconciliationConsumer({ reconciler: new Reconciler({ payments }), bus, reportDir: dir });
  bus.subscribe(TYPES.SETTLEMENT_FILE_RECEIVED, (e) => consumer.onSettlementFile(e));
  await bus.publish(createEvent(TYPES.SETTLEMENT_FILE_RECEIVED, { biller: 'electroco', day: '2026-12-01', csvText: `${HEADER}\nP-1,100.00,EC-1,PAID\n` }));
  const csv = fs.readFileSync(path.join(dir, 'reconciliation_electroco_2026-12-01.csv'), 'utf8');
  assert.match(csv, /LISTED_BUT_FAILED,P-1,Failed,100.00,100.00/);
  const done = bus.published.find((e) => e.type === TYPES.RECONCILIATION_COMPLETED);
  assert.equal(done.data.differences, 1);
});
