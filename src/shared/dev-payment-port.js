'use strict';

// Stand-in for the payment module's port so the worker and callback route run before the real
// PaymentService exists. It only logs. Replace by pointing PAYMENT_PORT at the real module.
// A port module exports create() returning:
//   applyBillerResult(paymentRef, result, source)   // idempotent; source = callback|requery|reconciliation
//   listUnknown()                                   // [{ paymentRef, biller, unknownSince (epoch ms) }]
//   listForSettlement(biller, day)                  // [{ paymentRef, biller, amountCents, state }]
// A contacts module exports create() returning: getContact(customerId) -> { phone, email, pushToken } | null

function create() {
  return {
    async applyBillerResult(paymentRef, result, source) {
      console.log(`[dev-payment-port] ${source}: ${paymentRef} -> ${result.status}`);
    },
    async listUnknown() { return []; },
    async listForSettlement() { return []; },
    async getContact(customerId) { return { phone: `+20-dev-${customerId}`, pushToken: null, email: null }; }
  };
}

module.exports = { create };
