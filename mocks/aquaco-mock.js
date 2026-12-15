'use strict';

// AquaCo mock: XML over HTTP, slow, own error codes, rejects amounts above the bill (4021).

const { MockState, createMockServer } = require('./common');
const xml = require('../src/billers/xml');

const BILL_CENTS = 12050; // 120.50 EGP
const reply = (root, children) => ({ xml: xml.build(root, children) });
const fmt = (c) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`;

function createAquaCoMock(state = new MockState()) {
  return createMockServer(state, {
    'POST /aqua/inquiry': async ({ raw }) => {
      await state.maybeDelay();
      const account = xml.parse(raw)?.get('AccountNo');
      return !account || account === '000' ? reply('InquiryResponse', { Code: '4004' }) : reply('InquiryResponse', { Code: '0', AmountDue: fmt(BILL_CENTS) });
    },
    'POST /aqua/pay': async ({ raw }) => {
      const doc = xml.parse(raw);
      const ref = doc.get('Ref');
      if (state.paid.has(ref)) return reply('PayResponse', { Code: '0', TxnId: state.paid.get(ref).txn });
      await state.maybeDelay();
      if (state.mode === 'refuse') return reply('PayResponse', { Code: '5001' });
      const amount = /^\d+(\.\d{1,2})?$/.test(doc.get('Amount') || '') ? Math.round(Number(doc.get('Amount')) * 100) : null;
      if (amount === null) return reply('PayResponse', { Code: '4000' });
      if (amount > BILL_CENTS) return reply('PayResponse', { Code: '4021' });
      return reply('PayResponse', { Code: '0', TxnId: state.record(ref, amount, 'AQ').txn });
    },
    'POST /aqua/status': async ({ raw }) => {
      const ref = xml.parse(raw)?.get('Ref');
      return state.paid.has(ref)
        ? reply('StatusResponse', { Code: '0', State: 'PAID', TxnId: state.paid.get(ref).txn })
        : reply('StatusResponse', { Code: '0', State: 'NOT_FOUND' });
    }
  });
}

module.exports = { createAquaCoMock, BILL_CENTS };
