'use strict';

const crypto = require('node:crypto');
const { WalletError } = require('../wallet/errors');
const { toCents, toPositiveCents, formatCents } = require('../wallet/money');
const { stateOf } = require('./payment-state');

class PaymentService {
  constructor({ wallet, store, fees, limits, billers, bus, levelOf, billerTimeoutMs, clock, idGenerator, checkBiller }) {
    this.wallet = wallet;
    this.checkBiller = checkBiller || (async () => true);
    this.store = store;
    this.fees = fees;
    this.limits = limits;
    this.billers = billers;
    this.bus = bus;
    this.levelOf = levelOf;
    this.billerTimeoutMs = billerTimeoutMs || 10000;
    this.clock = clock || (() => new Date());
    this.idGenerator = idGenerator || (() => crypto.randomUUID());
  }

  async pay({ customerId, agentId, billerCode, fields, amount, idempotencyKey }) {
    const amountCents = toPositiveCents(amount);
    if (typeof idempotencyKey !== 'string' || idempotencyKey.length === 0) {
      throw new WalletError('INVALID_IDEMPOTENCY_KEY', 'idempotencyKey is required');
    }

    const existing = await this.store.findByIdempotency(customerId, idempotencyKey);
    if (existing) {
      return this._view(existing, true);
    }

    if (!await this.checkBiller(billerCode)) throw new WalletError('UNKNOWN_BILLER', 'Biller unavailable');
    const customerWallet = await this.wallet.getWalletByUserId(customerId);
    if (!customerWallet) {
      throw new WalletError('WALLET_NOT_FOUND', 'Customer has no wallet', { customerId });
    }

    let agentWalletId = null;
    if (agentId) {
      const agentWallet = await this.wallet.getWalletByUserId(agentId);
      if (!agentWallet) {
        throw new WalletError('WALLET_NOT_FOUND', 'Agent has no wallet', { agentId });
      }
      agentWalletId = agentWallet.id;
    }
    const quote = this.fees.calculate({
      billerCode, amount: formatCents(amountCents), at: this.clock(), hasAgent: Boolean(agentId)
    });
    const limitReason = await this._checkLimits(customerId, quote.amount);
    const created = await this.store.create({
      id: this.idGenerator(),
      idempotencyKey,
      customerId,
      walletId: customerWallet.id,
      biller: billerCode,
      amount: quote.amount,
      fee: quote.fee,
      commission: quote.commission,
      agentWalletId,
      state: 'INITIATED',
      createdAt: this.clock()
    });
    if (!created.created) {
      return this._view(created.payment, true);
    }
    const payment = created.payment;

    if (limitReason) {
      return this._reject(payment.id, limitReason);
    }
    try {
      await this.wallet.hold({ walletId: payment.walletId, paymentId: payment.id, amount: quote.total });
    } catch (err) {
      if (err.code === 'INSUFFICIENT_FUNDS') {
        return this._reject(payment.id, 'INSUFFICIENT_FUNDS');
      }
      throw err;
    }
    await this._move(payment.id, 'INITIATED', 'FUNDS_HELD', 'funds held');
    await this._move(payment.id, 'FUNDS_HELD', 'SENT_TO_BILLER', 'sent to biller');

    const result = await this._callBiller(payment, fields);
    await this.applyBillerResult(payment.id, result, 'live');

    return this._view(await this.store.findById(payment.id), false);
  }

  async inquire({ billerCode, fields }) {
    if (!await this.checkBiller(billerCode)) throw new WalletError('UNKNOWN_BILLER', 'Biller unavailable');
    let result;
    try {
      result = await this.billers.get(String(billerCode).toLowerCase()).inquire(fields);
    } catch (err) {
      result = { status: 'UNKNOWN' };
    }
    if (!result || !Number.isSafeInteger(result.amountCents)) {
      throw new WalletError('BILLER_UNAVAILABLE', 'The bill could not be fetched from the biller now', { billerCode });
    }
    const quote = this.fees.calculate({ billerCode, amount: formatCents(result.amountCents), at: this.clock() });
    return { billerCode, amount: quote.amount, fee: quote.fee, total: quote.total };
  }

  async getPayment(customerId, id) {
    const payment = await this.store.findById(id);
    if (!payment || payment.customerId !== customerId) {
      throw new WalletError('PAYMENT_NOT_FOUND', 'Payment not found', { paymentId: id });
    }
    const history = await this.store.getHistory(id);
    return {
      ...this._view(payment, false),
      history: history.map((h) => ({ from: h.from, to: h.to, reason: h.reason, at: new Date(h.at).toISOString() }))
    };
  }

  async applyBillerResult(paymentRef, result, source) {
    const payment = await this.store.findById(paymentRef);
    if (!payment) {
      throw new WalletError('PAYMENT_NOT_FOUND', 'Payment not found', { paymentRef });
    }
    if (result.status === 'SUCCESS') {
      return this._complete(payment, source);
    }
    if (result.status === 'FAILED') {
      return this._fail(payment, result, source);
    }
    if (result.status === 'UNKNOWN') {
      return this._markUnknown(payment, result, source);
    }
    if (result.status === 'PENDING') {
      return;
    }
    throw new WalletError('INVALID_BILLER_RESULT', `Unsupported biller status: ${result.status}`, { status: result.status });
  }

  async _markUnknown(payment, result, source) {
    if (payment.state !== 'SENT_TO_BILLER') {
      return;
    }
    const changed = await this._move(
      payment.id, 'SENT_TO_BILLER', 'UNKNOWN', `no final answer (${source}): ${result.reason || 'UNKNOWN'}`
    );
    if (!changed) {
      return;
    }
    await this.bus.publish({
      type: 'PaymentUnknown',
      data: {
        paymentRef: payment.id,
        customerId: payment.customerId,
        biller: payment.biller,
        amount: payment.amount,
        occurredAt: this.clock().toISOString()
      }
    });
  }

  async _fail(payment, result, source) {
    if (payment.state === 'REFUNDED') {
      return;
    }
    const reason = result.reason || 'BILLER_REFUSED';
    if (payment.state !== 'FAILED') {
      const changed = await this._move(payment.id, payment.state, 'FAILED', `biller refused (${source}): ${reason}`, { reason });
      if (!changed) {
        return;
      }
    }
    await this.wallet.release({ walletId: payment.walletId, paymentId: payment.id, reason });
    if (!(await this._move(payment.id, 'FAILED', 'REFUNDED', 'hold released'))) {
      return;
    }
    await this.bus.publish({
      type: 'PaymentFailed',
      data: {
        paymentRef: payment.id,
        customerId: payment.customerId,
        biller: payment.biller,
        amount: payment.amount,
        reason,
        occurredAt: this.clock().toISOString()
      }
    });
  }

  async _complete(payment, source) {
    if (payment.state === 'REFUNDED' || payment.state === 'FAILED') {
      return;
    }
    const changed = payment.state !== 'COMPLETED'
      && await this._move(payment.id, payment.state, 'COMPLETED', `biller confirmed (${source})`);
    if (changed || payment.state === 'COMPLETED') {
      const captured = await this.wallet.capture({
        walletId: payment.walletId,
        paymentId: payment.id,
        feeAmount: payment.fee,
        commissionAmount: payment.commission,
        agentWalletId: payment.agentWalletId || undefined
      });
      if (!changed && captured.alreadyProcessed) {
        return;
      }
      await this.bus.publish({
        type: 'PaymentCompleted',
        data: {
          paymentRef: payment.id,
          customerId: payment.customerId,
          biller: payment.biller,
          amount: payment.amount,
          occurredAt: this.clock().toISOString()
        }
      });
    }
  }

  async _callBiller(payment, fields) {
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve({ status: 'UNKNOWN', reason: 'TIMEOUT' }), this.billerTimeoutMs);
    });
    try {
      const adapter = this.billers.get(payment.biller.toLowerCase());
      return await Promise.race([adapter.pay(payment.id, toCents(payment.amount), fields), timeout]);
    } catch (err) {
      return { status: 'UNKNOWN', reason: 'ADAPTER_ERROR' };
    } finally {
      clearTimeout(timer);
    }
  }

  async _checkLimits(customerId, amount) {
    const day = this.clock().toISOString().slice(0, 10);
    const spentToday = await this.store.sumSpentToday(customerId, day);
    try {
      this.limits.check({ amount, level: await this.levelOf(customerId), spentToday });
      return null;
    } catch (err) {
      if (['BELOW_MINIMUM', 'ABOVE_MAXIMUM', 'DAILY_LIMIT_EXCEEDED'].includes(err.code)) {
        return err.code;
      }
      throw err;
    }
  }

  async _reject(id, reason) {
    stateOf('INITIATED').transitionTo('REJECTED');
    await this.store.transition(id, 'INITIATED', 'REJECTED', reason, { reason });
    return this._view(await this.store.findById(id), false);
  }

  async _move(id, from, to, reason, extra = {}) {
    stateOf(from).transitionTo(to);
    const r = await this.store.transition(id, from, to, reason, extra);
    return r.changed;
  }

  _view(payment, duplicate) {
    return {
      paymentId: payment.id,
      state: payment.state,
      amount: payment.amount,
      fee: payment.fee,
      total: formatCents(toCents(payment.amount) + toCents(payment.fee)),
      reason: payment.reason || null,
      duplicate
    };
  }
}

module.exports = { PaymentService };
