'use strict';

// Runs the SAME contract against a real PostgreSQL. It is skipped automatically
// unless the `pg` package is installed and DATABASE_URL is set, e.g.:
//   docker compose up -d db
//   DATABASE_URL=postgres://postgres:postgres@localhost:5432/appdb node --test tests/wallet/wallet-service.pg.test.js

const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { WalletService, PgStore, ensureSystemAccounts } = require('../../src/wallet');
const { defineWalletServiceContract } = require('./contract');

let pg = null;
try {
  pg = require('pg');
} catch {
  pg = null;
}
const databaseUrl = process.env.DATABASE_URL;

if (!pg || !databaseUrl) {
  test('PgStore contract', { skip: 'needs the `pg` package and DATABASE_URL' }, () => {});
} else {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 20 });
  const schema = fs.readFileSync(path.join(__dirname, '../../db/wallet-schema.sql'), 'utf8');

  async function seedUser() {
    const id = crypto.randomUUID();
    await pool.query(
      'INSERT INTO users (id, name, phone, role) VALUES ($1, $2, $3, $4)',
      [id, 'test', `p-${id}`, 'CUSTOMER']);
    return id;
  }

  async function createPgEnv() {
    const store = new PgStore({ pool });
    const systemActorId = await seedUser();
    const payLinkWallet = await store.createWallet({
      id: crypto.randomUUID(), userId: await seedUser(), currency: 'EGP'
    });
    const serviceFor = (s) => new WalletService({ store: s, payLinkWalletId: payLinkWallet.id, systemActorId });
    const service = serviceFor(store);
    return {
      store,
      service,
      serviceFor,
      systemActorId,
      payLinkWalletId: payLinkWallet.id,
      async newWallet() {
        return (await service.createWallet({ userId: await seedUser() })).id;
      },
      async close() {}
    };
  }

  test.before(async () => {
    await pool.query(schema);
  });
  test.after(async () => {
    await pool.end();
  });

  defineWalletServiceContract('PgStore', createPgEnv);

  test('ensureSystemAccounts is idempotent and returns the fixed ids', async () => {
    const assert = require('node:assert/strict');
    const first = await ensureSystemAccounts(pool);
    const second = await ensureSystemAccounts(pool);
    assert.deepEqual(first, second);
    const service = new WalletService({ store: new PgStore({ pool }), ...first });
    assert.equal((await service.getBalance(first.payLinkWalletId)).currency, 'EGP');
  });

  test('PgStore: ledger_entries and audit_log are append-only at the database level', async () => {
    const env = await createPgEnv();
    const w = await env.newWallet();
    await env.service.topUp({ walletId: w, amount: '10.00', reference: 'append-only' });
    const assert = require('node:assert/strict');
    await assert.rejects(pool.query('UPDATE ledger_entries SET reason = $1 WHERE wallet_id = $2', ['x', w]), /append-only/);
    await assert.rejects(pool.query('DELETE FROM ledger_entries WHERE wallet_id = $1', [w]), /append-only/);
    await assert.rejects(pool.query('DELETE FROM audit_log WHERE actor_id = $1', [env.systemActorId]), /append-only/);
  });
}
