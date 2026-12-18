'use strict';

// Shared pieces of the three mock billers (small HTTP servers that can fail on purpose).
// Switch behaviour at runtime: POST /admin/mode {"mode":"delay","delaySeconds":12}

const http = require('node:http');

class MockState {
  constructor({ mode = 'success', delaySeconds = 0 } = {}) {
    this.mode = mode;               // success | refuse | delay | error500 (TopUpNet adds more)
    this.delaySeconds = delaySeconds;
    this.paid = new Map();          // ref -> { amountCents, txn }
  }

  record(ref, amountCents, prefix) {
    if (!this.paid.has(ref)) this.paid.set(ref, { amountCents, txn: `${prefix}-${String(this.paid.size + 1).padStart(6, '0')}` });
    return this.paid.get(ref);
  }

  async maybeDelay() {
    if (this.mode === 'delay' && this.delaySeconds > 0) await new Promise((r) => setTimeout(r, this.delaySeconds * 1000));
  }
}

function settlementCsv(paid, extra = [], omit = []) {
  const skip = new Set(omit);
  const rows = [...paid].filter(([ref]) => !skip.has(ref)).map(([ref, rec]) => [ref, rec.amountCents, rec.txn]);
  for (const item of extra) {
    const [ref, amount] = item.split(':');
    rows.push([ref, Math.round(Number(amount) * 100), `EXTRA-${ref}`]);
  }
  const fmt = (c) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`;
  return ['payment_ref,amount,biller_ref,status', ...rows.map(([r, c, t]) => `${r},${fmt(c)},${t},PAID`)].join('\n') + '\n';
}

// routes: { 'POST /path': async (req, body, url) => ({ status, json|text|xml }), 'GET /prefix/*': ... }
function createMockServer(state, routes) {
  return http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString();
    const url = new URL(req.url, 'http://mock');
    const send = (out) => {
      const type = out.xml !== undefined ? 'text/xml' : out.text !== undefined ? 'text/csv' : 'application/json';
      res.writeHead(out.status || 200, { 'Content-Type': type });
      res.end(out.xml ?? out.text ?? JSON.stringify(out.json ?? {}));
    };
    try {
      if (req.method === 'GET' && url.pathname === '/health') return send({ json: { status: 'ok' } });
      if (req.method === 'GET' && url.pathname === '/settlement') {
        return send({ text: settlementCsv(state.paid, url.searchParams.getAll('extra'), url.searchParams.getAll('omit')) });
      }
      if (req.method === 'POST' && url.pathname === '/admin/mode') {
        const body = JSON.parse(raw || '{}');
        state.mode = body.mode ?? state.mode;
        state.delaySeconds = Number(body.delaySeconds ?? state.delaySeconds);
        return send({ json: { mode: state.mode, delaySeconds: state.delaySeconds } });
      }
      for (const [key, handler] of Object.entries(routes)) {
        const [method, pattern] = key.split(' ');
        const prefix = pattern.endsWith('/*');
        const match = prefix ? url.pathname.startsWith(pattern.slice(0, -1)) : url.pathname === pattern;
        if (req.method === method && match) return send(await handler({ raw, url, headers: req.headers }));
      }
      return send({ status: 404, json: { error: 'NOT_FOUND' } });
    } catch (err) {
      return send({ status: 500, json: { error: String(err) } });
    }
  });
}

const listen = (server, port = 0, host = '127.0.0.1') => new Promise((resolve) => server.listen(port, host, () => resolve(server.address().port)));
const close = (server) => new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve); });

module.exports = { MockState, createMockServer, settlementCsv, listen, close };
