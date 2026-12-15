'use strict';

const { createSettings } = require('../../src/shared/settings');
const { memoryLogger } = require('../../src/shared/logger');

// Stand-in for the payment module's port (the real one belongs to the payment owner).
class FakePayments {
  constructor({ unknown = [], settlement = [] } = {}) {
    this.applied = [];
    this.unknown = unknown;
    this.settlement = settlement;
    this.failNext = false;
  }
  async applyBillerResult(paymentRef, result, source) {
    if (this.failNext) { this.failNext = false; throw new Error('payment service down'); }
    this.applied.push({ paymentRef, status: result.status, reason: result.reason, source });
  }
  async listUnknown() { return this.unknown; }
  async listForSettlement() { return this.settlement; }
}

const settingsFor = (urls, extra = {}) => createSettings({
  timeoutMs: 1000,
  callbackBaseUrl: 'http://localhost:3000',
  billerOptions: Object.fromEntries(Object.entries(urls).map(([k, v]) => [`BILLER_${k.toUpperCase()}_URL`, v])),
  ...extra
});

module.exports = { FakePayments, settingsFor, memoryLogger };
