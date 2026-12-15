'use strict';

// TopUpNet (mobile top-up). REST + JSON, asynchronous. pay() answers "accepted" at once, which
// is PENDING, not a result. The final answer arrives minutes later on our callback URL
// (parseCallback) or through queryStatus.

const { STATUS, billerResult, unknown, inquiryResult, BillerAdapter, InvalidCallbackError } = require('../contract');
const { send } = require('../http');
const { formatCents } = require('../../wallet/money');

const NAME = 'topupnet';
const JSON_HEADERS = { 'Content-Type': 'application/json' };

function fromFinalStatus(status, data) {
  if (status === 'success') return billerResult(STATUS.SUCCESS, { billerRef: data.topup_id, raw: data });
  if (status === 'failed') return billerResult(STATUS.FAILED, { errorCode: data.error_code ?? null, reason: 'BILLER_REFUSED', raw: data });
  return billerResult(STATUS.PENDING, { billerRef: data.topup_id, raw: data });
}

class TopUpNetAdapter extends BillerAdapter {
  constructor(baseUrl, timeoutMs, callbackUrl) {
    super();
    this.name = NAME;
    this.base = baseUrl.replace(/\/$/, '');
    this.timeoutMs = timeoutMs;
    this.callbackUrl = callbackUrl;
  }

  // Top-ups have no bill: the customer chooses the amount, so there is nothing to ask the biller.
  async inquire(fields) {
    if (!fields.phone_number) return inquiryResult(false, { reason: 'MISSING_FIELD:phone_number' });
    return inquiryResult(true);
  }

  async pay(paymentRef, amountCents, fields) {
    const body = { reference: paymentRef, phone: fields.phone_number, amount: formatCents(amountCents), callback_url: this.callbackUrl };
    const r = await send(`${this.base}/api/topup`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body), timeoutMs: this.timeoutMs });
    if (r.networkError) return unknown('NO_ANSWER', r.networkError);
    if (r.status >= 500) return unknown(`HTTP_${r.status}`, 'BILLER_ERROR');
    const data = r.json();
    if (!data) return unknown('BAD_RESPONSE', 'BILLER_BAD_RESPONSE');
    const status = String(data.status || '').toLowerCase();
    if (r.status === 202 && status === 'accepted') return billerResult(STATUS.PENDING, { billerRef: data.topup_id, raw: data });
    if (status === 'rejected' || (r.status >= 400 && r.status < 500)) {
      return billerResult(STATUS.FAILED, { errorCode: data.error_code || `HTTP_${r.status}`, reason: 'BILLER_REFUSED', raw: data });
    }
    return unknown('BAD_RESPONSE', 'BILLER_BAD_RESPONSE');
  }

  async queryStatus(paymentRef) {
    const r = await send(`${this.base}/api/topup/${encodeURIComponent(paymentRef)}`, { timeoutMs: this.timeoutMs });
    if (r.networkError) return unknown('NO_ANSWER', r.networkError);
    if (r.status === 404) return unknown('NOT_FOUND_AT_BILLER', 'NOT_FOUND_AT_BILLER');
    const data = r.json();
    if (!data) return unknown('BAD_RESPONSE', 'BILLER_BAD_RESPONSE');
    return fromFinalStatus(String(data.status || '').toLowerCase(), data);
  }

  parseCallback(payload) {
    const status = String(payload?.status || '').toLowerCase();
    if (!payload?.reference || !['success', 'failed'].includes(status)) throw new InvalidCallbackError('malformed TopUpNet callback');
    return { paymentRef: String(payload.reference), result: fromFinalStatus(status, payload) };
  }
}

function build(settings) {
  const callbackUrl = `${settings.callbackBaseUrl.replace(/\/$/, '')}/callbacks/${NAME}`;
  return new TopUpNetAdapter(settings.opt(NAME, 'url', 'http://localhost:9003'), settings.timeoutMs, callbackUrl);
}

module.exports = { NAME, build, TopUpNetAdapter };
