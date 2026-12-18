'use strict';

const { WalletError } = require('../wallet');

class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

// HTTP status for every error code the wallet service can raise.
const STATUS_BY_WALLET_CODE = Object.freeze({
  INVALID_ID: 400,
  INVALID_AMOUNT: 400,
  INVALID_REFERENCE: 400,
  INVALID_FEE: 400,
  INVALID_CURRENCY: 400,
  INVALID_PAGINATION: 400,
  WALLET_NOT_FOUND: 404,
  USER_NOT_FOUND: 404,
  HOLD_NOT_FOUND: 404,
  INSUFFICIENT_FUNDS: 422,
  HOLD_CONFLICT: 409,
  INVALID_HOLD_STATE: 409,
  DUPLICATE_REFERENCE_CONFLICT: 409,
  DUPLICATE_OPERATION: 409
});

function errorBody(code, message, details) {
  const error = { code, message };
  if (details !== undefined) {
    error.details = details;
  }
  return { error };
}

// Converts anything thrown by a handler into { status, body }. Unknown errors
// become a generic 500 and never leak internals to the client.
function errorToResponse(err) {
  if (err instanceof ApiError) {
    return { status: err.status, body: errorBody(err.code, err.message, err.details) };
  }
  if (err instanceof WalletError && STATUS_BY_WALLET_CODE[err.code]) {
    return { status: STATUS_BY_WALLET_CODE[err.code], body: errorBody(err.code, err.message, err.details) };
  }
  return { status: 500, body: errorBody('INTERNAL_ERROR', 'Unexpected server error') };
}

module.exports = { ApiError, errorToResponse, errorBody, STATUS_BY_WALLET_CODE };
