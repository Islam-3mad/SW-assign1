'use strict';

// ElectroCo (electricity). REST + JSON, fast. API v1 and v2 live in this one file on purpose:
// the v2 change request (field names change, pounds -> piasters, signed requests) is absorbed
// here and in configuration only. Select with BILLER_ELECTROCO_API_VERSION=1|2.

const crypto = require('node:crypto');
const { STATUS, billerResult, unknown, inquiryResult, BillerAdapter } = require('../contract');
const { send } = require('../http');
const { ConfigError } = require('../../shared/settings');
const { toCents, formatCents } = require('../../wallet/money');

const NAME = 'electroco';
const JSON_HEADERS = { 'Content-Type': 'application/json' };

class ElectroCoV1Adapter extends BillerAdapter {
  constructor(baseUrl, timeoutMs) {
    super();
    this.name = NAME;
    this.base = baseUrl.replace(/\/$/, '');
    this.timeoutMs = timeoutMs;
  }

  async inquire(fields) {
    if (!fields.meter_number) return inquiryResult(false, { reason: 'MISSING_FIELD:meter_number' });
    const r = await send(`${this.base}/api/v1/inquiry`, {
      method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ meter_number: fields.meter_number }), timeoutMs: this.timeoutMs
    });
    if (r.networkError) return inquiryResult(false, { reason: 'BILLER_UNAVAILABLE' });
    if (r.status === 404) return inquiryResult(false, { reason: 'BILL_NOT_FOUND' });
    try {
      if (r.status !== 200) throw new Error('bad status');
      return inquiryResult(true, { amountCents: toCents(r.json().amount_due) });
    } catch {
      return inquiryResult(false, { reason: 'BILLER_BAD_RESPONSE' });
    }
  }

  async pay(paymentRef, amountCents, fields) {
    const body = { reference: paymentRef, meter_number: fields.meter_number, amount: formatCents(amountCents) };
    const r = await send(`${this.base}/api/v1/pay`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body), timeoutMs: this.timeoutMs });
    return this.interpret(r);
  }

  async queryStatus(paymentRef) {
    const r = await send(`${this.base}/api/v1/payments/${encodeURIComponent(paymentRef)}`, { timeoutMs: this.timeoutMs });
    if (r.status === 404) return unknown('NOT_FOUND_AT_BILLER', 'NOT_FOUND_AT_BILLER'); // stays Unknown until reconciliation
    return this.interpret(r);
  }

  interpret(r) {
    if (r.networkError) return unknown('NO_ANSWER', r.networkError);
    if (r.status >= 500) return unknown(`HTTP_${r.status}`, 'BILLER_ERROR');
    const data = r.json();
    if (!data) return unknown('BAD_RESPONSE', 'BILLER_BAD_RESPONSE');
    const status = String(data.status || '').toUpperCase();
    if (r.status === 200 && status === 'PAID') return billerResult(STATUS.SUCCESS, { billerRef: data.transaction_id, raw: data });
    if (status === 'REFUSED' || (r.status >= 400 && r.status < 500)) {
      return billerResult(STATUS.FAILED, { errorCode: data.error_code || `HTTP_${r.status}`, reason: 'BILLER_REFUSED', raw: data });
    }
    return unknown('BAD_RESPONSE', 'BILLER_BAD_RESPONSE');
  }
}

// API v2: camelCase fields, integer piasters, HMAC-SHA256 signature on every request.
class ElectroCoV2Adapter extends BillerAdapter {
  constructor(baseUrl, timeoutMs, secret, clock = () => Date.now()) {
    super();
    this.name = NAME;
    this.base = baseUrl.replace(/\/$/, '');
    this.timeoutMs = timeoutMs;
    this.secret = secret;
    this.clock = clock;
  }

  post(path, body) {
    const raw = JSON.stringify(body);
    const timestamp = String(Math.floor(this.clock() / 1000));
    const signature = crypto.createHmac('sha256', this.secret).update(`${timestamp}.${raw}`).digest('hex');
    return send(`${this.base}${path}`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'X-Timestamp': timestamp, 'X-Signature': signature },
      body: raw,
      timeoutMs: this.timeoutMs
    });
  }

  async inquire(fields) {
    if (!fields.meter_number) return inquiryResult(false, { reason: 'MISSING_FIELD:meter_number' });
    const r = await this.post('/api/v2/bills/inquire', { meterNo: fields.meter_number });
    if (r.networkError) return inquiryResult(false, { reason: 'BILLER_UNAVAILABLE' });
    if (r.status === 404) return inquiryResult(false, { reason: 'BILL_NOT_FOUND' });
    const data = r.status === 200 ? r.json() : null;
    if (!data || !Number.isSafeInteger(data.billAmountPiasters)) return inquiryResult(false, { reason: 'BILLER_BAD_RESPONSE' });
    return inquiryResult(true, { amountCents: data.billAmountPiasters });
  }

  async pay(paymentRef, amountCents, fields) {
    return this.interpret(await this.post('/api/v2/payments', {
      paymentRef, meterNo: fields.meter_number, amountPiasters: amountCents
    }));
  }

  async queryStatus(paymentRef) {
    const r = await this.post('/api/v2/payments/status', { paymentRef });
    if (r.status === 404) return unknown('NOT_FOUND_AT_BILLER', 'NOT_FOUND_AT_BILLER');
    return this.interpret(r);
  }

  interpret(r) {
    if (r.networkError) return unknown('NO_ANSWER', r.networkError);
    if (r.status === 401 || r.status === 403) return billerResult(STATUS.FAILED, { errorCode: `HTTP_${r.status}`, reason: 'SIGNATURE_REJECTED' });
    if (r.status >= 500) return unknown(`HTTP_${r.status}`, 'BILLER_ERROR');
    const data = r.json();
    if (!data) return unknown('BAD_RESPONSE', 'BILLER_BAD_RESPONSE');
    const result = String(data.result || '').toUpperCase();
    if (r.status === 200 && result === 'OK') return billerResult(STATUS.SUCCESS, { billerRef: data.txnId, raw: data });
    if (result === 'DECLINED' || (r.status >= 400 && r.status < 500)) {
      return billerResult(STATUS.FAILED, { errorCode: data.code || `HTTP_${r.status}`, reason: 'BILLER_REFUSED', raw: data });
    }
    return unknown('BAD_RESPONSE', 'BILLER_BAD_RESPONSE');
  }
}

function build(settings) {
  const baseUrl = settings.opt(NAME, 'url', 'http://localhost:9001');
  const version = settings.opt(NAME, 'api_version', '1');
  if (version === '1') return new ElectroCoV1Adapter(baseUrl, settings.timeoutMs);
  if (version === '2') return new ElectroCoV2Adapter(baseUrl, settings.timeoutMs, settings.opt(NAME, 'secret', null, true));
  throw new ConfigError(`unsupported ElectroCo API version ${version}`);
}

module.exports = { NAME, build, ElectroCoV1Adapter, ElectroCoV2Adapter };
