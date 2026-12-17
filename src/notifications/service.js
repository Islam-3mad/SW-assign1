'use strict';

// Notifications (FR-22, FR-23, hard case 5). NotificationObserver subscribes to payment events
// (Observer pattern). NotificationService never throws: a provider that is down ends as an
// "undelivered" record and the payment is unaffected. Events arrive at least once, so a
// (event, payment, channel) already finished is skipped.
// Retry rule (brief 2.6): 1 first attempt + 3 retries, then "undelivered".

const { CHANNELS } = require('./providers');
const { TYPES } = require('../shared/events');
const { consoleLogger } = require('../shared/logger');

const REASON_TEXT = {
  AMOUNT_EXCEEDS_BILL: 'the amount is higher than the bill',
  ACCOUNT_NOT_FOUND: 'the account number was not found',
  BILLER_REFUSED: 'the service provider refused the payment',
  NOT_IN_SETTLEMENT_FILE: 'the service provider did not receive the payment'
};
const DEFAULT_REASON = 'the service provider could not process the payment';
const TEMPLATES = {
  [TYPES.PAYMENT_COMPLETED]: ({ amount, biller, paymentRef }) =>
    `PayLink: your payment of ${amount} EGP to ${biller} was successful. Ref ${paymentRef}.`,
  [TYPES.PAYMENT_FAILED]: ({ amount, biller, paymentRef, reason }) =>
    `PayLink: your payment of ${amount} EGP to ${biller} failed because ${REASON_TEXT[reason] || DEFAULT_REASON}. ` +
    `The money is back in your wallet. Ref ${paymentRef}.`
};

class MemoryDeliveryLog {
  constructor() { this.records = []; }
  async finished(eventType, paymentRef, channel) {
    return this.records.some((r) => r.eventType === eventType && r.paymentRef === paymentRef && r.channel === channel);
  }
  async add(record) { this.records.push(record); }
}

class PgDeliveryLog {
  constructor(pool) { this.pool = pool; }
  async finished(eventType, paymentRef, channel) {
    const res = await this.pool.query(
      'SELECT 1 FROM notification_deliveries WHERE event_type=$1 AND payment_ref=$2 AND channel=$3', [eventType, paymentRef, channel]
    );
    return res.rowCount > 0;
  }
  async add(r) {
    await this.pool.query(
      `INSERT INTO notification_deliveries (event_type, payment_ref, channel, status, attempts, last_error)
       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (event_type, payment_ref, channel) DO NOTHING`,
      [r.eventType, r.paymentRef, r.channel, r.status, r.attempts, r.lastError || null]
    );
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class NotificationService {
  constructor({ providers, contacts, deliveryLog = new MemoryDeliveryLog(), maxRetries = 3, retryDelayMs = 5000, sleeper = sleep, logger = consoleLogger }) {
    Object.assign(this, { providers, contacts, deliveryLog, maxRetries, retryDelayMs, sleeper, logger });
  }

  async handle(event) {
    if (!TEMPLATES[event.type]) return;
    const contact = await this.contacts.getContact(event.data.customerId);
    if (!contact) {
      this.logger.warn(`no contact for customer ${event.data.customerId}, nothing sent for ${event.data.paymentRef}`);
      return;
    }
    const body = TEMPLATES[event.type](event.data);
    const targets = [[CHANNELS.SMS, contact.phone], [CHANNELS.PUSH, contact.pushToken], [CHANNELS.EMAIL, contact.email]];
    for (const [channel, recipient] of targets) {
      if (recipient && this.providers[channel]) await this.deliver(event, channel, recipient, body);
    }
  }

  async deliver(event, channel, recipient, body) {
    const { paymentRef } = event.data;
    if (await this.deliveryLog.finished(event.type, paymentRef, channel)) return;
    const attempts = this.maxRetries + 1;
    let lastError = null;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        await this.providers[channel].send(recipient, 'PayLink payment update', body);
        await this.deliveryLog.add({ eventType: event.type, paymentRef, channel, status: 'delivered', attempts: attempt });
        return;
      } catch (err) {
        lastError = String(err);
        if (attempt < attempts) await this.sleeper(this.retryDelayMs);
      }
    }
    this.logger.error(`notification undelivered payment=${paymentRef} channel=${channel}`);
    await this.deliveryLog.add({ eventType: event.type, paymentRef, channel, status: 'undelivered', attempts, lastError });
  }
}

class NotificationObserver {
  constructor(service) { this.service = service; }
  attach(bus) {
    const handler = (event) => this.service.handle(event);
    bus.subscribe(TYPES.PAYMENT_COMPLETED, handler);
    bus.subscribe(TYPES.PAYMENT_FAILED, handler);
  }
}

module.exports = { NotificationService, NotificationObserver, MemoryDeliveryLog, PgDeliveryLog, REASON_TEXT };
