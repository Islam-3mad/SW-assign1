'use strict';

// ElectroCo mock: serves API v1 and API v2 (signed, piasters) from the same state.
// Modes: success | refuse | delay (answers late but still records the payment) | error500.

const crypto = require('node:crypto');
const { MockState, createMockServer } = require('./common');

const BILL_CENTS = 35000; // 350.00 EGP
const money = (c) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`;
const cents = (text) => Math.round(Number(text) * 100);

function createElectroCoMock(state = new MockState(), { secret = 'dev-secret' } = {}) {
  const paidReply = (ref) => state.paid.get(ref);
  const signatureOk = ({ raw, headers }) => {
    const ts = headers['x-timestamp'] || '';
    const expected = crypto.createHmac('sha256', secret).update(`${ts}.${raw}`).digest('hex');
    const given = String(headers['x-signature'] || '');
    return Math.abs(Date.now() / 1000 - Number(ts)) <= 300 && given.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  };
  const bad = { status: 401, json: { error: 'BAD_SIGNATURE' } };

  return createMockServer(state, {
    'POST /api/v1/inquiry': async ({ raw }) => {
      if (state.mode === 'error500') return { status: 500, json: { error: 'boom' } };
      await state.maybeDelay();
      const meter = JSON.parse(raw).meter_number;
      return meter === '000' ? { status: 404, json: { error: 'NO_BILL' } } : { json: { meter_number: meter, amount_due: money(BILL_CENTS) } };
    },
    'POST /api/v1/pay': async ({ raw }) => {
      const body = JSON.parse(raw);
      if (!state.paid.has(body.reference)) {
        if (state.mode === 'error500') return { status: 500, json: { error: 'boom' } };
        if (state.mode === 'refuse') return { json: { status: 'REFUSED', error_code: 'E100', message: 'Meter suspended' } };
        await state.maybeDelay();
        state.record(body.reference, cents(body.amount), 'EC');
      }
      return { json: { status: 'PAID', transaction_id: paidReply(body.reference).txn } };
    },
    'GET /api/v1/payments/*': async ({ url }) => {
      const ref = decodeURIComponent(url.pathname.split('/').pop());
      return state.paid.has(ref) ? { json: { status: 'PAID', transaction_id: paidReply(ref).txn } } : { status: 404, json: { error: 'NOT_FOUND' } };
    },
    'POST /api/v2/bills/inquire': async (req) => {
      if (!signatureOk(req)) return bad;
      await state.maybeDelay();
      const meter = JSON.parse(req.raw).meterNo;
      return meter === '000' ? { status: 404, json: { error: 'NO_BILL' } } : { json: { meterNo: meter, billAmountPiasters: BILL_CENTS } };
    },
    'POST /api/v2/payments': async (req) => {
      if (!signatureOk(req)) return bad;
      const body = JSON.parse(req.raw);
      if (!state.paid.has(body.paymentRef)) {
        if (state.mode === 'error500') return { status: 500, json: { error: 'boom' } };
        if (state.mode === 'refuse') return { json: { result: 'DECLINED', code: 'D100', message: 'Meter suspended' } };
        await state.maybeDelay();
        state.record(body.paymentRef, body.amountPiasters, 'EC2');
      }
      return { json: { result: 'OK', txnId: paidReply(body.paymentRef).txn } };
    },
    'POST /api/v2/payments/status': async (req) => {
      if (!signatureOk(req)) return bad;
      const ref = JSON.parse(req.raw).paymentRef;
      return state.paid.has(ref) ? { json: { result: 'OK', txnId: paidReply(ref).txn } } : { status: 404, json: { error: 'NOT_FOUND' } };
    }
  });
}

module.exports = { createElectroCoMock, BILL_CENTS };
