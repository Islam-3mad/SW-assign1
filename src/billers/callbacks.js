'use strict';

// Asynchronous biller callbacks (FR-14, hard case 6). Only the first callback for a
// (biller, payment) is forwarded to the payment service. Later ones are ignored and logged.
// The dedupe log must be shared by every app instance, so production uses PgCallbackLog.

const { UnknownBillerError, InvalidCallbackError } = require('./contract');
const { consoleLogger } = require('../shared/logger');

const OUTCOME = Object.freeze({ APPLIED: 'applied', DUPLICATE: 'duplicate', INVALID: 'invalid' });

class MemoryCallbackLog {
  constructor() { this.keys = new Set(); }
  async recordIfNew(key) {
    if (this.keys.has(key)) return false;
    this.keys.add(key);
    return true;
  }
  async forget(key) { this.keys.delete(key); }
}

class PgCallbackLog {
  constructor(pool) { this.pool = pool; }
  async recordIfNew(key, { biller = '', paymentRef = '', status = '', payload = {} } = {}) {
    const res = await this.pool.query(
      `INSERT INTO biller_callbacks (dedupe_key, biller, payment_ref, status, payload)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT (dedupe_key) DO NOTHING`,
      [key, biller, paymentRef, status, JSON.stringify(payload)]
    );
    return res.rowCount === 1;
  }
  async forget(key) { await this.pool.query('DELETE FROM biller_callbacks WHERE dedupe_key = $1', [key]); }
}

class CallbackHandler {
  constructor({ factory, payments, callbackLog, logger = consoleLogger }) {
    Object.assign(this, { factory, payments, callbackLog, logger });
  }

  async handle(biller, payload) {
    let parsed;
    try {
      parsed = this.factory.get(biller).parseCallback(payload);
    } catch (err) {
      if (err instanceof UnknownBillerError || err instanceof InvalidCallbackError) {
        this.logger.warn(`invalid callback for biller=${biller}`);
        return OUTCOME.INVALID;
      }
      throw err;
    }
    const { paymentRef, result } = parsed;
    const key = `${String(biller).toLowerCase()}:${paymentRef}`;
    const isNew = await this.callbackLog.recordIfNew(key, { biller, paymentRef, status: result.status, payload });
    if (!isNew) {
      this.logger.warn(`duplicate callback ignored biller=${biller} payment=${paymentRef} status=${result.status}`);
      return OUTCOME.DUPLICATE;
    }
    try {
      await this.payments.applyBillerResult(paymentRef, result, 'callback');
    } catch (err) {
      await this.callbackLog.forget(key); // let the biller's retry through, otherwise the result would be lost
      throw err;
    }
    return OUTCOME.APPLIED;
  }
}

module.exports = { CallbackHandler, MemoryCallbackLog, PgCallbackLog, OUTCOME };
