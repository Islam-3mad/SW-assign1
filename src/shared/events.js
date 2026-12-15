'use strict';

// Domain events exchanged between modules. The payment module publishes PaymentCompleted /
// PaymentFailed / PaymentUnknown AFTER the state change is committed. Amounts are decimal
// strings ("352.50"), never floats. Delivery is at-least-once: consumers must be idempotent.

const TYPES = Object.freeze({
  PAYMENT_COMPLETED: 'PaymentCompleted',
  PAYMENT_FAILED: 'PaymentFailed',
  PAYMENT_UNKNOWN: 'PaymentUnknown',
  SETTLEMENT_FILE_RECEIVED: 'SettlementFileReceived',
  RECONCILIATION_COMPLETED: 'ReconciliationCompleted'
});

const REQUIRED = {
  [TYPES.PAYMENT_COMPLETED]: ['paymentRef', 'customerId', 'biller', 'amount'],
  [TYPES.PAYMENT_FAILED]: ['paymentRef', 'customerId', 'biller', 'amount', 'reason'],
  [TYPES.PAYMENT_UNKNOWN]: ['paymentRef', 'customerId', 'biller', 'amount'],
  [TYPES.SETTLEMENT_FILE_RECEIVED]: ['biller', 'day', 'csvText'],
  [TYPES.RECONCILIATION_COMPLETED]: ['biller', 'day', 'matched', 'differences']
};

function createEvent(type, data) {
  const required = REQUIRED[type];
  if (!required) throw new Error(`unknown event type ${type}`);
  for (const field of required) {
    if (data[field] === undefined || data[field] === null) throw new Error(`${type} needs ${field}`);
  }
  return Object.freeze({ type, data: Object.freeze({ occurredAt: new Date().toISOString(), ...data }) });
}

const encode = (event) => JSON.stringify(event);

function decode(text) {
  const { type, data } = JSON.parse(text);
  return createEvent(type, data);
}

module.exports = { TYPES, createEvent, encode, decode };
