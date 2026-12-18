'use strict';

const { WalletError } = require('../wallet/errors');
const { toPositiveCents, toCents, formatCents } = require('../wallet/money');

class LimitsChecker {
  constructor({ minPayment, maxPayment, dailyLimit }) {
    this.minCents = toCents(minPayment, 'minPayment');
    this.maxCents = toCents(maxPayment, 'maxPayment');
    this.dailyCents = new Map(
      Object.entries(dailyLimit).map(([level, value]) => [level, toCents(value, 'dailyLimit')])
    );
  }

  check({ amount, level, spentToday = '0.00' }) {
    const amountCents = toPositiveCents(amount);
    const dailyLimitCents = this.dailyCents.get(level);
    if (dailyLimitCents === undefined) {
      throw new WalletError('INVALID_LEVEL', `Unknown verification level: ${level}`, { level });
    }
    if (amountCents < this.minCents) {
      throw new WalletError(
        'BELOW_MINIMUM',
        `Payment is below the minimum of ${formatCents(this.minCents)} EGP`,
        { minimum: formatCents(this.minCents) }
      );
    }
    if (amountCents > this.maxCents) {
      throw new WalletError(
        'ABOVE_MAXIMUM',
        `Payment is above the maximum of ${formatCents(this.maxCents)} EGP`,
        { maximum: formatCents(this.maxCents) }
      );
    }
    const spentCents = toCents(spentToday, 'spentToday');
    if (spentCents + amountCents > dailyLimitCents) {
      throw new WalletError(
        'DAILY_LIMIT_EXCEEDED',
        `This payment exceeds your daily limit of ${formatCents(dailyLimitCents)} EGP`,
        {
          limit: formatCents(dailyLimitCents),
          remaining: formatCents(Math.max(dailyLimitCents - spentCents, 0))
        }
      );
    }
  }
}

module.exports = { LimitsChecker };