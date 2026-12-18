'use strict';

// All money is handled as integer cents (piasters) internally and as decimal
// strings ("352.50") at the boundaries. Floating point is never used (NFR-07).

const { WalletError } = require('./errors');

// Up to 12 integer digits + 2 decimals fits numeric(14,2) and Number.isSafeInteger.
const DECIMAL_RE = /^\d{1,12}(\.\d{1,2})?$/;

function toCents(value, field = 'amount') {
  let text;
  if (typeof value === 'string') {
    text = value.trim();
  } else if (typeof value === 'number' && Number.isFinite(value)) {
    text = String(value);
  } else {
    throw new WalletError('INVALID_AMOUNT', `${field} must be a decimal string like "352.50"`, { field });
  }
  if (!DECIMAL_RE.test(text)) {
    throw new WalletError(
      'INVALID_AMOUNT',
      `${field} must be a non-negative decimal with at most 2 decimal places`,
      { field }
    );
  }
  const [whole, fraction = ''] = text.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

function toPositiveCents(value, field = 'amount') {
  const cents = toCents(value, field);
  if (cents <= 0) {
    throw new WalletError('INVALID_AMOUNT', `${field} must be greater than zero`, { field });
  }
  return cents;
}

function formatCents(cents) {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

// Parses a signed numeric(14,2) text coming back from the database.
function fromDecimalString(text) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(text));
  if (!match) {
    throw new Error(`Unexpected decimal value: ${text}`);
  }
  const fraction = (match[3] || '').padEnd(2, '0').slice(0, 2);
  const cents = Number(match[2]) * 100 + Number(fraction);
  return match[1] === '-' ? 0 - cents : cents;
}

module.exports = { toCents, toPositiveCents, formatCents, fromDecimalString };
