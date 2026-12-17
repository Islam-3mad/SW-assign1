'use strict';

// PostgreSQL payment store, same contract as MemoryPaymentStore. Schema: db/payment-schema.sql.
// Each write is one SQL statement, so the state change and its history row commit together.

const { toCents, formatCents } = require('../../wallet/money');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLUMNS = 'id, idempotency_key, customer_id, wallet_id, biller, amount::text AS amount, ' +
  'fee::text AS fee, commission::text AS commission, agent_wallet_id, state, reason, ' +
  'created_at, updated_at, state_since';
const COUNTS_TOWARD_DAILY_LIMIT = ['FUNDS_HELD', 'SENT_TO_BILLER', 'UNKNOWN', 'COMPLETED'];

function map(row) {
  if (!row) return null;
  return {
    id: row.id,
    idempotencyKey: row.idempotency_key,
    customerId: row.customer_id,
    walletId: row.wallet_id,
    biller: row.biller,
    amount: row.amount,
    fee: row.fee,
    commission: row.commission,
    agentWalletId: row.agent_wallet_id,
    state: row.state,
    reason: row.reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    stateSince: row.state_since
  };
}

class PgPaymentStore {
  constructor({ pool }) {
    if (!pool) throw new Error('PgPaymentStore requires a pg.Pool');
    this.pool = pool;
  }

  async _many(where, params) {
    const { rows } = await this.pool.query(`SELECT ${COLUMNS} FROM payments ${where}`, params);
    return rows.map(map);
  }

  async create(p) {
    const { rows } = await this.pool.query(
      'WITH ins AS (INSERT INTO payments (id, idempotency_key, customer_id, wallet_id, biller, amount, fee, ' +
      'commission, agent_wallet_id, state, created_at, updated_at, state_since) ' +
      'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,$11) ' +
      'ON CONFLICT (customer_id, idempotency_key) DO NOTHING RETURNING *), ' +
      "hist AS (INSERT INTO payment_history (payment_id, to_state, reason, at) SELECT id, state, 'created', created_at FROM ins) " +
      `SELECT ${COLUMNS} FROM ins`,
      [p.id, p.idempotencyKey, p.customerId, p.walletId, p.biller, p.amount, p.fee, p.commission,
        p.agentWalletId, p.state, p.createdAt || new Date()]);
    if (rows[0]) return { created: true, payment: map(rows[0]) };
    return { created: false, payment: await this.findByIdempotency(p.customerId, p.idempotencyKey) };
  }

  async findById(id) {
    if (!UUID_RE.test(String(id))) return null;
    return (await this._many('WHERE id = $1', [id]))[0] || null;
  }

  async findByIdempotency(customerId, key) {
    return (await this._many('WHERE customer_id = $1 AND idempotency_key = $2', [customerId, key]))[0] || null;
  }

  async transition(id, expectedState, newState, reason = null, extra = {}) {
    const { rows } = await this.pool.query(
      'WITH upd AS (UPDATE payments SET state = $3::varchar, reason = COALESCE($5::varchar, reason), ' +
      'updated_at = now(), state_since = now() WHERE id = $1 AND state = $2::varchar RETURNING *), ' +
      'hist AS (INSERT INTO payment_history (payment_id, from_state, to_state, reason) ' +
      'SELECT id, $2::varchar, $3::varchar, $4::varchar FROM upd) ' +
      `SELECT ${COLUMNS} FROM upd`,
      [id, expectedState, newState, reason, extra.reason || null]);
    if (rows[0]) return { changed: true, payment: map(rows[0]) };
    return { changed: false, payment: await this.findById(id) };
  }

  async getHistory(id) {
    const { rows } = await this.pool.query(
      'SELECT from_state AS "from", to_state AS "to", reason, at FROM payment_history WHERE payment_id = $1 ORDER BY seq', [id]);
    return rows;
  }

  listByState(state) {
    return this._many('WHERE state = $1 ORDER BY created_at', [state]);
  }

  listByBillerAndDay(biller, day) {
    return this._many(
      "WHERE lower(biller) = lower($1) AND (created_at AT TIME ZONE 'UTC')::date = $2::date ORDER BY created_at",
      [biller, day]);
  }

  listAll() {
    return this._many('ORDER BY created_at', []);
  }

  async sumSpentToday(customerId, day) {
    const { rows } = await this.pool.query(
      'SELECT COALESCE(SUM(amount), 0)::text AS total FROM payments WHERE customer_id = $1 ' +
      "AND state = ANY($2) AND (created_at AT TIME ZONE 'UTC')::date = $3::date",
      [customerId, COUNTS_TOWARD_DAILY_LIMIT, day]);
    return formatCents(toCents(rows[0].total));
  }
}

module.exports = { PgPaymentStore };
