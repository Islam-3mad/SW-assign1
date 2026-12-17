'use strict';

// Contract between Biller Integration (this module) and Payment Processing.
// - Amounts are integer cents (piasters), the same unit as the wallet module. The amount sent
//   to a biller is the BILL amount, never the service fee.
// - The payment reference is the idempotency key: paying the same reference twice == once.
// - Adapters never throw for biller/network problems. Timeouts and transport errors come back
//   as UNKNOWN (the money stays held), an explicit refusal comes back as FAILED.

const STATUS = Object.freeze({ SUCCESS: 'SUCCESS', FAILED: 'FAILED', PENDING: 'PENDING', UNKNOWN: 'UNKNOWN' });

const billerResult = (status, extra = {}) =>
  Object.freeze({ status, billerRef: null, errorCode: null, reason: null, raw: null, ...extra });

const unknown = (errorCode, reason) => billerResult(STATUS.UNKNOWN, { errorCode, reason });

const inquiryResult = (found, { amountCents = null, reason = null } = {}) =>
  Object.freeze({ found, amountCents, reason });

class UnknownBillerError extends Error {}
class InvalidCallbackError extends Error {}

class BillerAdapter {
  /** @returns {Promise<{found:boolean, amountCents:number|null, reason:string|null}>} */
  async inquire() { throw new Error('not implemented'); }
  /** @returns {Promise<object>} a billerResult; must never throw for biller problems */
  async pay() { throw new Error('not implemented'); }
  async queryStatus() { throw new Error('not implemented'); }
  /** Billers that call back override this. Throws InvalidCallbackError on a malformed payload. */
  parseCallback() { throw new InvalidCallbackError(`${this.name} does not use callbacks`); }
}

module.exports = { STATUS, billerResult, unknown, inquiryResult, BillerAdapter, UnknownBillerError, InvalidCallbackError };
