'use strict';

const { ApiError } = require('../wallet-api/http-errors');

const KEY_RE = /^[A-Za-z0-9._:-]{1,100}$/;
const STATUS_BY_STATE = Object.freeze({
  COMPLETED: 200,
  REFUNDED: 200,
  REJECTED: 422,
  SENT_TO_BILLER: 202,
  UNKNOWN: 202
});

function requireObject(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError(400, 'INVALID_BODY', 'Request body must be a JSON object');
  }
  return body;
}

function requireBiller(body) {
  if (typeof body.billerCode !== 'string' || body.billerCode.length === 0) {
    throw new ApiError(400, 'INVALID_BODY', 'billerCode is required');
  }
  const fields = body.fields === undefined ? {} : body.fields;
  if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) {
    throw new ApiError(400, 'INVALID_BODY', 'fields must be an object');
  }
  return { billerCode: body.billerCode, fields };
}

function createPaymentHandlers({ paymentService }) {
  return {
    async inquiry({ body }) {
      const { billerCode, fields } = requireBiller(requireObject(body));
      return { status: 200, body: await paymentService.inquire({ billerCode, fields }) };
    },

    async pay({ user, body, headers }) {
      const key = headers['idempotency-key'];
      if (typeof key !== 'string' || !KEY_RE.test(key)) {
        throw new ApiError(400, 'INVALID_IDEMPOTENCY_KEY', 'Idempotency-Key header is required (1-100 chars A-Z a-z 0-9 . _ : -)');
      }
      const checked = requireObject(body);
      const { billerCode, fields } = requireBiller(checked);
      const isAgent = user.role === 'AGENT';
      if (isAgent && (typeof checked.customerId !== 'string' || checked.customerId.length === 0)) {
        throw new ApiError(400, 'INVALID_BODY', 'customerId is required when an agent pays for a customer');
      }
      const result = await paymentService.pay({
        customerId: isAgent ? checked.customerId : user.userId,
        agentId: isAgent ? user.userId : undefined,
        billerCode, fields, amount: checked.amount, idempotencyKey: key
      });
      return { status: STATUS_BY_STATE[result.state] || 200, body: result };
    },

    async getPayment({ user, params }) {
      return { status: 200, body: await paymentService.getPayment(user.userId, params.id) };
    }
  };
}

module.exports = { createPaymentHandlers };