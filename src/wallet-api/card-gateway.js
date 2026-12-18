'use strict';

// Simulated card gateway for wallet top-ups (US-05: "simulated card").
// Deterministic so tests and demos are repeatable:
//   tok_declined / tok_insufficient / tok_expired -> declined with a reason
//   missing token                                   -> declined
//   anything else                                   -> approved
// A real gateway must treat `reference` as its own idempotency key.

const DECLINES = Object.freeze({
  tok_declined: 'Card was declined by the issuer',
  tok_insufficient: 'Insufficient funds on the card',
  tok_expired: 'Card has expired'
});

class SimulatedCardGateway {
  constructor() {
    this.calls = [];
  }

  async charge({ amount, cardToken, reference }) {
    this.calls.push({ amount, cardToken, reference });
    if (typeof cardToken !== 'string' || cardToken.length === 0) {
      return { approved: false, reason: 'Card details are missing' };
    }
    if (DECLINES[cardToken]) {
      return { approved: false, reason: DECLINES[cardToken] };
    }
    return { approved: true, reason: null };
  }
}

module.exports = { SimulatedCardGateway };
