'use strict';

// Re-query of Unknown payments (FR-13). Command pattern: each attempt is a RequeryCommand.
// Brief 2.6: "re-queried up to 3 times (after 1, 5 and 15 minutes)" - read as offsets from the
// moment the payment became Unknown. After the last attempt the payment waits for
// reconciliation. This job NEVER refunds: it only reports what the biller said.

const { STATUS } = require('./contract');
const { TYPES } = require('../shared/events');
const { consoleLogger } = require('../shared/logger');

const ERROR_RETRY_MS = 30000;

class RequeryScheduler {
  constructor({ factory, payments, delaysSeconds, now = () => Date.now(), onExhausted = null, logger = consoleLogger }) {
    Object.assign(this, { factory, payments, now, onExhausted, logger });
    this.delaysMs = delaysSeconds.map((s) => s * 1000);
    this.queue = [];
  }

  onPaymentUnknown(event) {
    const since = Date.parse(event.data.occurredAt);
    this.schedule(event.data.paymentRef, event.data.biller, 1, since);
  }

  // After a restart the queue is gone: rebuild it from payments still Unknown.
  async recover() {
    const now = this.now();
    const unknown = await this.payments.listUnknown();
    for (const p of unknown) {
      const passed = this.delaysMs.filter((d) => p.unknownSince + d <= now).length;
      this.schedule(p.paymentRef, p.biller, Math.max(passed, 1), p.unknownSince);
    }
    return unknown.length;
  }

  pending() { return [...this.queue].sort((a, b) => a.dueAt - b.dueAt); }

  schedule(paymentRef, biller, attempt, unknownSince) {
    if (this.queue.some((c) => c.paymentRef === paymentRef && c.attempt === attempt)) return;
    this.queue.push({ paymentRef, biller, attempt, unknownSince, dueAt: unknownSince + this.delaysMs[attempt - 1] });
  }

  async runDue() {
    const now = this.now();
    const due = this.queue.filter((c) => c.dueAt <= now);
    this.queue = this.queue.filter((c) => c.dueAt > now);
    for (const command of due) await this.execute(command);
    return due.length;
  }

  async execute(command) {
    const result = await this.factory.get(command.biller).queryStatus(command.paymentRef);
    if (result.status === STATUS.SUCCESS || result.status === STATUS.FAILED) {
      try {
        await this.payments.applyBillerResult(command.paymentRef, result, 'requery');
      } catch (err) {
        this.logger.error(`could not apply requery result for ${command.paymentRef}, will retry`, { error: String(err) });
        this.queue.push({ ...command, dueAt: this.now() + ERROR_RETRY_MS });
      }
      return;
    }
    if (command.attempt < this.delaysMs.length) {
      this.schedule(command.paymentRef, command.biller, command.attempt + 1, command.unknownSince);
      return;
    }
    this.logger.warn(`payment ${command.paymentRef} still unknown after ${command.attempt} re-queries: waiting for reconciliation`);
    if (this.onExhausted) this.onExhausted(command);
  }
}

module.exports = { RequeryScheduler, UNKNOWN_EVENT: TYPES.PAYMENT_UNKNOWN };
