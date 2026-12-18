'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const { WalletService, MemoryStore } = require('../../src/wallet');
const { createWalletRouter, StaticTokenAuthenticator, SimulatedCardGateway } = require('../../src/wallet-api');

const silentLogger = { error() {} };

// Builds a real WalletService (MemoryStore) + the wallet router on a real HTTP
// server, with a customer, a second customer, an agent and an admin (no wallet).
async function startApi({ wrap } = {}) {
  const store = new MemoryStore();
  const systemActorId = crypto.randomUUID();
  const payLinkWallet = await store.createWallet({
    id: crypto.randomUUID(), userId: crypto.randomUUID(), currency: 'EGP'
  });
  const service = new WalletService({ store, payLinkWalletId: payLinkWallet.id, systemActorId });

  const users = {
    alice: { userId: crypto.randomUUID(), role: 'CUSTOMER', token: 'tok-alice' },
    bob: { userId: crypto.randomUUID(), role: 'CUSTOMER', token: 'tok-bob' },
    agent: { userId: crypto.randomUUID(), role: 'AGENT', token: 'tok-agent' },
    admin: { userId: crypto.randomUUID(), role: 'ADMIN', token: 'tok-admin' }
  };
  const wallets = {};
  for (const name of ['alice', 'bob', 'agent']) {
    wallets[name] = (await service.createWallet({ userId: users[name].userId })).id;
  }

  const authenticator = new StaticTokenAuthenticator(Object.fromEntries(
    Object.values(users).map((u) => [u.token, { userId: u.userId, role: u.role }])));
  const cardGateway = new SimulatedCardGateway();
  const router = createWalletRouter({ walletService: service, authenticator, cardGateway, logger: silentLogger });
  const handler = wrap ? wrap(router) : (req, res) => router(req, res);
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  async function call(method, path, { as, body, headers = {}, rawBody } = {}) {
    const finalHeaders = { ...headers };
    if (as) {
      finalHeaders.Authorization = `Bearer ${users[as].token}`;
    }
    let payload;
    if (rawBody !== undefined) {
      payload = rawBody;
      finalHeaders['Content-Type'] = 'application/json';
    } else if (body !== undefined) {
      payload = JSON.stringify(body);
      finalHeaders['Content-Type'] = 'application/json';
    }
    const res = await fetch(`${base}${path}`, { method, headers: finalHeaders, body: payload });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, body: json, headers: res.headers, text };
  }

  return {
    service, store, users, wallets, cardGateway, payLinkWalletId: payLinkWallet.id, call,
    async fund(name, amount) {
      await service.topUp({ walletId: wallets[name], amount, reference: `seed-${crypto.randomUUID()}`, method: 'test' });
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
    }
  };
}

module.exports = { startApi };
