'use strict';

// AquaCo (water). SOAP-style XML over HTTP, slow (2-4 s), own error codes. An explicit non-zero
// code means AquaCo processed nothing -> FAILED. Anything unreadable -> UNKNOWN (money stays held).

const { STATUS, billerResult, unknown, inquiryResult, BillerAdapter } = require('../contract');
const { send } = require('../http');
const xml = require('../xml');
const { toCents, formatCents } = require('../../wallet/money');

const NAME = 'aquaco';
const HEADERS = { 'Content-Type': 'text/xml; charset=utf-8' };
const ERROR_REASONS = { 4004: 'ACCOUNT_NOT_FOUND', 4021: 'AMOUNT_EXCEEDS_BILL', 5001: 'BILLER_REFUSED' };
const reasonFor = (code) => ERROR_REASONS[code] || `UNMAPPED_ERROR_${code}`;

class AquaCoAdapter extends BillerAdapter {
  constructor(baseUrl, timeoutMs) {
    super();
    this.name = NAME;
    this.base = baseUrl.replace(/\/$/, '');
    this.timeoutMs = timeoutMs;
  }

  post(path, body) {
    return send(`${this.base}${path}`, { method: 'POST', headers: HEADERS, body, timeoutMs: this.timeoutMs });
  }

  async inquire(fields) {
    if (!fields.account_number) return inquiryResult(false, { reason: 'MISSING_FIELD:account_number' });
    const r = await this.post('/aqua/inquiry', xml.build('InquiryRequest', { AccountNo: fields.account_number }));
    if (r.networkError) return inquiryResult(false, { reason: 'BILLER_UNAVAILABLE' });
    const doc = r.status < 500 ? xml.parse(r.text) : null;
    if (!doc) return inquiryResult(false, { reason: 'BILLER_BAD_RESPONSE' });
    const code = doc.get('Code');
    if (code !== '0') return inquiryResult(false, { reason: reasonFor(code) });
    try {
      return inquiryResult(true, { amountCents: toCents(doc.get('AmountDue')) });
    } catch {
      return inquiryResult(false, { reason: 'BILLER_BAD_RESPONSE' });
    }
  }

  async pay(paymentRef, amountCents, fields) {
    const r = await this.post('/aqua/pay', xml.build('PayRequest', {
      Ref: paymentRef, AccountNo: fields.account_number || '', Amount: formatCents(amountCents)
    }));
    if (r.networkError) return unknown('NO_ANSWER', r.networkError);
    const doc = r.status < 500 ? xml.parse(r.text) : null;
    if (!doc || doc.root !== 'PayResponse') return unknown(`HTTP_${r.status}`, 'BILLER_BAD_RESPONSE');
    const code = doc.get('Code');
    if (code === '0') return billerResult(STATUS.SUCCESS, { billerRef: doc.get('TxnId'), raw: r.text });
    return billerResult(STATUS.FAILED, { errorCode: code, reason: reasonFor(code), raw: r.text });
  }

  async queryStatus(paymentRef) {
    const r = await this.post('/aqua/status', xml.build('StatusRequest', { Ref: paymentRef }));
    if (r.networkError) return unknown('NO_ANSWER', r.networkError);
    const doc = r.status < 500 ? xml.parse(r.text) : null;
    if (!doc) return unknown('BAD_RESPONSE', 'BILLER_BAD_RESPONSE');
    if ((doc.get('State') || '').toUpperCase() === 'PAID') return billerResult(STATUS.SUCCESS, { billerRef: doc.get('TxnId') });
    return unknown('NOT_FOUND_AT_BILLER', 'NOT_FOUND_AT_BILLER');
  }
}

function build(settings) {
  return new AquaCoAdapter(settings.opt(NAME, 'url', 'http://localhost:9002'), settings.timeoutMs);
}

module.exports = { NAME, build, AquaCoAdapter };
