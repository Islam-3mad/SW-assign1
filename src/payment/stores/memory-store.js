'use strict';

const { toCents, formatCents } = require('../../wallet/money');

const COUNTS_TOWARD_DAILY_LIMIT = new Set(['FUNDS_HELD', 'SENT_TO_BILLER', 'UNKNOWN', 'COMPLETED']);

class MemoryPaymentStore {
  constructor() {
    this.payments = new Map();
    this.byKey = new Map();
    this.history = new Map();
  }

  async create(payment) {
    const key = `${payment.customerId}:${payment.idempotencyKey}`;
    const existingId = this.byKey.get(key);
    if (existingId) {
      return { created: false, payment: { ...this.payments.get(existingId) } };
    }
    const now = payment.createdAt || new Date();
    const record = { ...payment, createdAt: now, updatedAt: now, stateSince: now };
    this.payments.set(record.id, record);
    this.byKey.set(key, record.id);
    this.history.set(record.id, [
      { from: null, to: record.state, reason: 'created', at: now }
    ]);
    return { created: true, payment: { ...record } };
  }

  async findById(id) {
    const p = this.payments.get(id);
    return p ? { ...p } : null;
  }

  async findByIdempotency(customerId, idempotencyKey) {
    const id = this.byKey.get(`${customerId}:${idempotencyKey}`);
    return id ? { ...this.payments.get(id) } : null;
  }

  async transition(id, expectedState, newState, reason = null, extra = {}) {
    const p = this.payments.get(id);
    if (!p) {
      return { changed: false, payment: null };
    }
    if (p.state !== expectedState) {
      return { changed: false, payment: { ...p } };
    }
    const now = new Date();
    Object.assign(p, extra, { state: newState, updatedAt: now, stateSince: now });
    this.history.get(id).push({ from: expectedState, to: newState, reason, at: now });
    return { changed: true, payment: { ...p } };
  }

  async getHistory(id) {
    return (this.history.get(id) || []).map((h) => ({ ...h }));
  }

  async listByState(state) {
    return [...this.payments.values()].filter((p) => p.state === state).map((p) => ({ ...p }));
  }

  async listByBillerAndDay(biller, day) {
    return [...this.payments.values()]
      .filter((p) => p.biller.toLowerCase() === String(biller).toLowerCase()
        && new Date(p.createdAt).toISOString().slice(0, 10) === day)
      .map((p) => ({ ...p }));
  }

  async listAll() {
    return [...this.payments.values()].map((p) => ({ ...p }));
  }

  async sumSpentToday(customerId, day) {
    let total = 0;
    for (const p of this.payments.values()) {
      if (
        p.customerId === customerId &&
        COUNTS_TOWARD_DAILY_LIMIT.has(p.state) &&
        new Date(p.createdAt).toISOString().slice(0, 10) === day
      ) {
        total += toCents(p.amount);
      }
    }
    return formatCents(total);
  }
}

module.exports = { MemoryPaymentStore };