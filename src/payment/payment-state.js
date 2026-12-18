'use strict';

const { WalletError } = require('../wallet/errors');

class PaymentState {
  constructor(name, allowed = []) {
    this.name = name;
    this.allowed = allowed;
  }

  get isFinal() {
    return this.allowed.length === 0;
  }

  canTransitionTo(target) {
    return this.allowed.includes(target);
  }

  transitionTo(target) {
    if (!STATES[target]) {
      throw new WalletError('INVALID_STATE', `Unknown payment state: ${target}`, { state: target });
    }
    if (!this.canTransitionTo(target)) {
      throw new WalletError(
        'INVALID_TRANSITION',
        `Payment cannot move from ${this.name} to ${target}`,
        { from: this.name, to: target }
      );
    }
    return STATES[target];
  }
}

class Initiated extends PaymentState {
  constructor() {
    super('INITIATED', ['FUNDS_HELD', 'REJECTED']);
  }
}

class FundsHeld extends PaymentState {
  constructor() {
    super('FUNDS_HELD', ['SENT_TO_BILLER']);
  }
}

class SentToBiller extends PaymentState {
  constructor() {
    super('SENT_TO_BILLER', ['COMPLETED', 'FAILED', 'UNKNOWN']);
  }
}

class Unknown extends PaymentState {
  constructor() {
    super('UNKNOWN', ['COMPLETED', 'FAILED']);
  }
}

class Failed extends PaymentState {
  constructor() {
    super('FAILED', ['REFUNDED']);
  }
}

class Completed extends PaymentState {
  constructor() {
    super('COMPLETED');
  }
}

class Rejected extends PaymentState {
  constructor() {
    super('REJECTED');
  }
}

class Refunded extends PaymentState {
  constructor() {
    super('REFUNDED');
  }
}

const STATES = Object.freeze({
  INITIATED: new Initiated(),
  FUNDS_HELD: new FundsHeld(),
  SENT_TO_BILLER: new SentToBiller(),
  UNKNOWN: new Unknown(),
  FAILED: new Failed(),
  COMPLETED: new Completed(),
  REJECTED: new Rejected(),
  REFUNDED: new Refunded()
});

function stateOf(name) {
  const state = STATES[name];
  if (!state) {
    throw new WalletError('INVALID_STATE', `Unknown payment state: ${name}`, { state: name });
  }
  return state;
}

module.exports = { PaymentState, STATES, stateOf };