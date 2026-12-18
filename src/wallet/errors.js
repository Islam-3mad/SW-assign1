'use strict';

const CODES = Object.freeze({
  INVALID_ID: 'INVALID_ID',
  INVALID_AMOUNT: 'INVALID_AMOUNT',
  INVALID_REFERENCE: 'INVALID_REFERENCE',
  INVALID_FEE: 'INVALID_FEE',
  INVALID_CURRENCY: 'INVALID_CURRENCY',
  INVALID_PAGINATION: 'INVALID_PAGINATION',
  WALLET_NOT_FOUND: 'WALLET_NOT_FOUND',
  USER_NOT_FOUND: 'USER_NOT_FOUND',
  INSUFFICIENT_FUNDS: 'INSUFFICIENT_FUNDS',
  HOLD_NOT_FOUND: 'HOLD_NOT_FOUND',
  HOLD_CONFLICT: 'HOLD_CONFLICT',
  INVALID_HOLD_STATE: 'INVALID_HOLD_STATE',
  DUPLICATE_REFERENCE_CONFLICT: 'DUPLICATE_REFERENCE_CONFLICT',
  DUPLICATE_OPERATION: 'DUPLICATE_OPERATION'
});

class WalletError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'WalletError';
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

module.exports = { WalletError, CODES };
