'use strict';

// TopUpNet mock: answers "accepted" at once, then calls the callback URL later.
// Modes: success | fail | duplicate (success callback sent twice, hard case 6) | refuse
// (rejected immediately) | no_callback (completes but never calls back; only a status query sees it).

const { MockState, createMockServer } = require('./common');

class TopUpState extends MockState {
  constructor({ mode = 'success', callbackDelayMs = 5000, callbackToken = null } = {}) {
    super({ mode });
    this.callbackDelayMs = callbackDelayMs;
    this.callbackToken = callbackToken;
    this.topups = new Map();
    this.callbacksSent = 0;
  }
}

function createTopUpNetMock(state = new TopUpState()) {
  async function finish(ref, url, topupId, final, times, send) {
    await new Promise((r) => setTimeout(r, state.callbackDelayMs));
    state.topups.get(ref).status = final;
    if (!send) return;
    for (let i = 0; i < times; i += 1) {
      try {
        const headers = { 'Content-Type': 'application/json', ...(state.callbackToken ? { 'X-Callback-Token': state.callbackToken } : {}) };
        await fetch(url, { method: 'POST', headers, body: JSON.stringify({ reference: ref, topup_id: topupId, status: final, error_code: final === 'failed' ? 'T500' : null }) });
      } catch { /* the real biller would retry later */ }
      state.callbacksSent += 1;
    }
  }

  return createMockServer(state, {
    'POST /api/topup': async ({ raw }) => {
      const body = JSON.parse(raw);
      const ref = body.reference;
      if (state.topups.has(ref)) return { status: 202, json: { status: 'accepted', topup_id: state.topups.get(ref).id } };
      if (state.mode === 'refuse') return { status: 422, json: { status: 'rejected', error_code: 'T400' } };
      const id = `TU-${String(state.topups.size + 1).padStart(6, '0')}`;
      state.topups.set(ref, { id, status: 'pending' });
      state.record(ref, Math.round(Number(body.amount) * 100), id); // listed in the settlement file
      finish(ref, body.callback_url, id, state.mode === 'fail' ? 'failed' : 'success', state.mode === 'duplicate' ? 2 : 1, state.mode !== 'no_callback');
      return { status: 202, json: { status: 'accepted', topup_id: id } };
    },
    'GET /api/topup/*': async ({ url }) => {
      const t = state.topups.get(decodeURIComponent(url.pathname.split('/').pop()));
      return t ? { json: { status: t.status, topup_id: t.id } } : { status: 404, json: { error: 'NOT_FOUND' } };
    }
  });
}

module.exports = { createTopUpNetMock, TopUpState };
