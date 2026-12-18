'use strict';

// Optional check of the real Express mount. Skipped automatically when express
// is not installed (it is a dependency of the main repo, so it runs there).

const test = require('node:test');
const assert = require('node:assert/strict');
const { startApi } = require('./helpers');
const { createWalletRouter, StaticTokenAuthenticator, SimulatedCardGateway } = require('../../src/wallet-api');

let express = null;
try {
  express = require('express');
} catch {
  express = null;
}

if (!express) {
  test('express mount', { skip: 'express is not installed here' }, () => {});
} else {
  test('mounted with app.use("/wallet", router) and a global express.json()', async () => {
    const api = await startApi();
    const app = express();
    app.use(express.json());
    app.use('/wallet', createWalletRouter({
      walletService: api.service,
      authenticator: new StaticTokenAuthenticator({ t: { userId: api.users.alice.userId, role: 'CUSTOMER' } }),
      cardGateway: new SimulatedCardGateway(),
      logger: { error() {} }
    }));
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const base = `http://127.0.0.1:${server.address().port}/wallet`;
      const headers = { Authorization: 'Bearer t', 'Content-Type': 'application/json', 'Idempotency-Key': 'ex-1' };
      const top = await fetch(`${base}/topups`, {
        method: 'POST', headers, body: JSON.stringify({ amount: '40.00', method: 'card', cardToken: 'tok_ok' })
      });
      assert.equal(top.status, 201);
      const bal = await fetch(`${base}/balance`, { headers });
      assert.equal((await bal.json()).available, '40.00');
    } finally {
      await new Promise((resolve) => server.close(resolve));
      await api.close();
    }
  });
}
