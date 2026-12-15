'use strict';

// Nightly reconciliation (FR-26, hard case 7). Compares the biller's settlement file with
// PayLink's records for the same biller and day.
// - Unknown at PayLink and in the file      -> tell the payment service SUCCESS.
// - Unknown at PayLink and not in the file  -> tell the payment service FAILED (brief 2.5).
// - Everything else that differs is only FLAGGED for support. Reconciliation never moves
//   money for payments that already reached a final state.

const fs = require('node:fs');
const path = require('node:path');
const { STATUS, billerResult } = require('../billers/contract');
const { TYPES, createEvent } = require('../shared/events');
const { consoleLogger } = require('../shared/logger');
const { toCents, formatCents } = require('../wallet/money');

const REQUIRED_COLUMNS = ['payment_ref', 'amount', 'biller_ref'];
const DIFF = Object.freeze({
  LISTED_BUT_FAILED: 'LISTED_BUT_FAILED',       // hard case 7: biller has it, PayLink says Failed
  LISTED_BUT_REFUNDED: 'LISTED_BUT_REFUNDED',   // worst case: customer refunded but biller was paid
  LISTED_BUT_NOT_COMPLETED: 'LISTED_BUT_NOT_COMPLETED',
  UNKNOWN_TO_PAYLINK: 'UNKNOWN_TO_PAYLINK',
  MISSING_AT_BILLER: 'MISSING_AT_BILLER',       // PayLink says Completed, biller never listed it
  AMOUNT_MISMATCH: 'AMOUNT_MISMATCH',
  DUPLICATE_IN_FILE: 'DUPLICATE_IN_FILE'
});

function parseSettlement(csvText) {
  const lines = String(csvText).split(/\r?\n/).filter((l) => l.trim() !== '');
  const header = (lines.shift() || '').split(',').map((h) => h.trim());
  if (!REQUIRED_COLUMNS.every((c) => header.includes(c))) throw new Error('settlement file is missing required columns');
  const rows = [];
  const invalid = [];
  lines.forEach((line, i) => {
    const cells = line.split(',');
    const rec = Object.fromEntries(header.map((h, idx) => [h, (cells[idx] || '').trim()]));
    const lineNo = i + 2;
    if (!rec.payment_ref) return invalid.push({ line: lineNo, error: 'missing payment_ref' });
    try {
      rows.push({ paymentRef: rec.payment_ref, amountCents: toCents(rec.amount), billerRef: rec.biller_ref });
    } catch {
      invalid.push({ line: lineNo, error: 'bad amount' });
    }
  });
  return { rows, invalid };
}

function reportToCsv(report) {
  const out = ['type,payment_ref,paylink_state,paylink_amount,file_amount'];
  const fmt = (c) => (c === null || c === undefined ? '' : formatCents(c));
  for (const d of report.differences) out.push([d.type, d.paymentRef, d.paylinkState || '', fmt(d.paylinkAmountCents), fmt(d.fileAmountCents)].join(','));
  return `${out.join('\n')}\n`;
}

class Reconciler {
  constructor({ payments, logger = consoleLogger }) {
    this.payments = payments;
    this.logger = logger;
  }

  async reconcile(biller, day, csvText) {
    const report = { biller, day, matched: 0, differences: [], resolved: [], invalidRows: [], applyErrors: [] };
    const { rows, invalid } = parseSettlement(csvText);
    report.invalidRows = invalid;
    const inFile = new Map();
    for (const row of rows) {
      if (inFile.has(row.paymentRef)) report.differences.push({ type: DIFF.DUPLICATE_IN_FILE, paymentRef: row.paymentRef, fileAmountCents: row.amountCents });
      else inFile.set(row.paymentRef, row);
    }
    const records = new Map((await this.payments.listForSettlement(biller, day)).map((r) => [r.paymentRef, r]));

    for (const [ref, row] of inFile) {
      const rec = records.get(ref);
      const base = { paymentRef: ref, fileAmountCents: row.amountCents };
      if (!rec) report.differences.push({ type: DIFF.UNKNOWN_TO_PAYLINK, ...base });
      else if (rec.amountCents !== row.amountCents) {
        report.differences.push({ type: DIFF.AMOUNT_MISMATCH, ...base, paylinkState: rec.state, paylinkAmountCents: rec.amountCents });
      } else if (rec.state === 'Completed') report.matched += 1;
      else if (rec.state === 'Unknown') await this.resolve(report, ref, billerResult(STATUS.SUCCESS, { billerRef: row.billerRef, reason: 'SETTLEMENT_FILE' }));
      else {
        const type = { Failed: DIFF.LISTED_BUT_FAILED, Refunded: DIFF.LISTED_BUT_REFUNDED }[rec.state] || DIFF.LISTED_BUT_NOT_COMPLETED;
        report.differences.push({ type, ...base, paylinkState: rec.state, paylinkAmountCents: rec.amountCents });
      }
    }
    for (const [ref, rec] of records) {
      if (inFile.has(ref)) continue;
      if (rec.state === 'Completed') report.differences.push({ type: DIFF.MISSING_AT_BILLER, paymentRef: ref, paylinkState: rec.state, paylinkAmountCents: rec.amountCents });
      else if (rec.state === 'Unknown') await this.resolve(report, ref, billerResult(STATUS.FAILED, { reason: 'NOT_IN_SETTLEMENT_FILE' }));
    }
    return report;
  }

  async resolve(report, ref, result) {
    try {
      await this.payments.applyBillerResult(ref, result, 'reconciliation');
      report.resolved.push({ paymentRef: ref, status: result.status });
    } catch (err) { // one bad payment must not stop the whole run
      this.logger.error(`could not apply reconciliation result for ${ref}`, { error: String(err) });
      report.applyErrors.push(ref);
    }
  }
}

// Event-driven entry point: SettlementFileReceived in, report file + ReconciliationCompleted out.
class ReconciliationConsumer {
  constructor({ reconciler, bus, reportDir = null }) {
    Object.assign(this, { reconciler, bus, reportDir });
  }

  async onSettlementFile(event) {
    const { biller, day, csvText } = event.data;
    const report = await this.reconciler.reconcile(biller, day, csvText);
    if (this.reportDir) {
      fs.mkdirSync(this.reportDir, { recursive: true });
      fs.writeFileSync(path.join(this.reportDir, `reconciliation_${biller}_${day}.csv`), reportToCsv(report));
    }
    await this.bus.publish(createEvent(TYPES.RECONCILIATION_COMPLETED, {
      biller, day, matched: report.matched, differences: report.differences.length
    }));
    return report;
  }
}

module.exports = { Reconciler, ReconciliationConsumer, parseSettlement, reportToCsv, DIFF };
