'use strict';

const { WalletError } = require('../wallet/errors');
const { toPositiveCents, toCents, formatCents } = require('../wallet/money');

// a * b / divisor with half-up rounding, integers only
function mulDivRound(a, b, divisor) {
  return Math.floor((a * b * 2 + divisor) / (divisor * 2));
}

class FixedFeeStrategy {
  constructor({ fee }) {
    this.feeCents = toCents(fee, 'fee');
  }

  calculate() {
    return this.feeCents;
  }
}

class PercentFeeStrategy {
  constructor({ basisPoints, min = '0.00' }) {
    if (!Number.isInteger(basisPoints) || basisPoints < 0) {
      throw new Error('basisPoints must be a non-negative integer');
    }
    this.basisPoints = basisPoints;
    this.minCents = toCents(min, 'min');
  }

  calculate(amountCents) {
    const raw = mulDivRound(amountCents, this.basisPoints, 10000);
    return Math.max(raw, this.minCents);
  }
}

class TieredFeeStrategy {
  constructor({ tiers, above }) {
    this.tiers = tiers
      .map((t) => ({ upToCents: toCents(t.upTo, 'upTo'), feeCents: toCents(t.fee, 'fee') }))
      .sort((x, y) => x.upToCents - y.upToCents);
    this.aboveCents = toCents(above, 'above');
  }

  calculate(amountCents) {
    const tier = this.tiers.find((t) => amountCents <= t.upToCents);
    return tier ? tier.feeCents : this.aboveCents;
  }
}

function buildStrategy(rule) {
  switch (rule.type) {
    case 'FIXED':
      return new FixedFeeStrategy(rule);
    case 'PERCENT':
      return new PercentFeeStrategy(rule);
    case 'TIERED':
      return new TieredFeeStrategy(rule);
    default:
      throw new Error(`Unknown fee type: ${rule.type}`);
  }
}

function dayOf(date) {
  return date.toISOString().slice(0, 10);
}

class FeeCalculator {
  constructor(config) {
    this.strategies = new Map(
      Object.entries(config.fees).map(([code, rule]) => [code, buildStrategy(rule)])
    );
    this.commissionPercent = config.agentCommissionPercent;
    this.promotion = config.promotion || null;
  }

  isPromotion(billerCode, at) {
    const p = this.promotion;
    if (!p || p.billerCode !== billerCode) {
      return false;
    }
    const day = dayOf(at);
    return day >= p.startDate && day <= p.endDate;
  }

  calculate({ billerCode, amount, at = new Date(), hasAgent = false }) {
    const strategy = this.strategies.get(billerCode);
    if (!strategy) {
      throw new WalletError('UNKNOWN_BILLER', `No fee rule for biller ${billerCode}`, { billerCode });
    }
    const amountCents = toPositiveCents(amount);
    const feeCents = this.isPromotion(billerCode, at) ? 0 : strategy.calculate(amountCents);
    const commissionCents = hasAgent
      ? Math.min(mulDivRound(feeCents, this.commissionPercent, 100), feeCents)
      : 0;

    return {
      amount: formatCents(amountCents),
      fee: formatCents(feeCents),
      total: formatCents(amountCents + feeCents),
      commission: formatCents(commissionCents)
    };
  }
}

module.exports = {
  FeeCalculator,
  FixedFeeStrategy,
  PercentFeeStrategy,
  TieredFeeStrategy
};