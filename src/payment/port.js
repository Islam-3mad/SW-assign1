'use strict';

const { toCents } = require('../wallet/money');

function createPort({ service, store }) {
  return {
    applyBillerResult: (paymentRef, result, source) => service.applyBillerResult(paymentRef, result, source),

    async listUnknown() {
      const items = await store.listByState('UNKNOWN');
      return items.map((p) => ({
        paymentRef: p.id,
        biller: p.biller,
        unknownSince: new Date(p.stateSince).getTime()
      }));
    },

    async listForSettlement(biller, day) {
      const items = await store.listByBillerAndDay(biller, day);
      return items.map((p) => ({
        paymentRef: p.id,
        biller: p.biller,
        amountCents: toCents(p.amount),
        state: p.state
      }));
    }
  };
}

// Used by the worker and the callback route (PAYMENT_PORT=./payment/port)
function create() {
  const { getRuntime } = require('./runtime');
  return createPort(getRuntime());
}

module.exports = { create, createPort };
