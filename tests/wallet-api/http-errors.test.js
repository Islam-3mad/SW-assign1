'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { WalletError, CODES } = require('../../src/wallet');
const { ApiError, errorToResponse, STATUS_BY_WALLET_CODE, extractBearerToken } = require('../../src/wallet-api');

test('every WalletError code has an HTTP status', () => {
  for (const code of Object.values(CODES)) {
    assert.ok(STATUS_BY_WALLET_CODE[code], `missing status for ${code}`);
  }
});

test('maps service errors to the documented statuses', () => {
  const expected = {
    INVALID_AMOUNT: 400, WALLET_NOT_FOUND: 404, INSUFFICIENT_FUNDS: 422, HOLD_CONFLICT: 409,
    INVALID_HOLD_STATE: 409, DUPLICATE_REFERENCE_CONFLICT: 409
  };
  for (const [code, status] of Object.entries(expected)) {
    const res = errorToResponse(new WalletError(code, 'msg', { a: 1 }));
    assert.equal(res.status, status);
    assert.deepEqual(res.body, { error: { code, message: 'msg', details: { a: 1 } } });
  }
});

test('ApiError keeps its status and unknown errors become a generic 500 without leaking', () => {
  assert.deepEqual(errorToResponse(new ApiError(403, 'FORBIDDEN', 'no')).body, { error: { code: 'FORBIDDEN', message: 'no' } });
  const res = errorToResponse(new Error('db password is hunter2'));
  assert.equal(res.status, 500);
  assert.equal(res.body.error.code, 'INTERNAL_ERROR');
  assert.ok(!JSON.stringify(res.body).includes('hunter2'));
});

test('extractBearerToken', () => {
  assert.equal(extractBearerToken('Bearer abc'), 'abc');
  assert.equal(extractBearerToken('bearer abc'), 'abc');
  assert.equal(extractBearerToken('Bearer'), null);
  assert.equal(extractBearerToken('Basic abc'), null);
  assert.equal(extractBearerToken(undefined), null);
});
