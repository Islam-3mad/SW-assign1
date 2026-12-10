'use strict';

// PostgreSQL store. `pool` is a pg.Pool (injected, so this file has no hard
// dependency on the `pg` package). Concurrency safety comes from locking the
// paying wallet row with SELECT ... FOR UPDATE inside the transaction, so
// concurrent holds on one wallet are serialized and the balance can never go
// negative. Schema: db/wallet-schema.sql.

const { WalletError } = require('../errors');
const { formatCents, fromDecimalString } = require('../money');

const ENTRY_COLUMNS =
  'seq, id, wallet_id, payment_id, refund_request_id, reference, amount::text AS amount, ' +
  'bucket, entry_type, reason, created_at';

function mapEntry(row) {
  return {
    seq: Number(row.seq),
    id: row.id,
    walletId: row.wallet_id,
    paymentId: row.payment_id,
    refundRequestId: row.refund_request_id,
    reference: row.reference,
    amountCents: fromDecimalString(row.amount),
    bucket: row.bucket,
    entryType: row.entry_type,
    reason: row.reason,
    createdAt: row.created_at
  };
}

function mapBalances(rows) {
  const balances = { availableCents: 0, heldCents: 0 };
  for (const row of rows) {
    if (row.bucket === 'AVAILABLE') {
      balances.availableCents = fromDecimalString(row.total);
    } else {
      balances.heldCents = fromDecimalString(row.total);
    }
  }
  return balances;
}

function translateError(err) {
  if (err instanceof WalletError) {
    return err;
  }
  if (err && err.code === '23505') {
    return new WalletError('DUPLICATE_OPERATION', 'This operation was already recorded');
  }
  return err;
}

function makeTx(client) {
  return {
    async getWallet(walletId) {
      const { rows } = await client.query(
        'SELECT id, user_id, currency FROM wallets WHERE id = $1', [walletId]);
      return rows[0] ? { id: rows[0].id, userId: rows[0].user_id, currency: rows[0].currency.trim() } : null;
    },
    async getBalances(walletId) {
      const { rows } = await client.query(
        'SELECT bucket, COALESCE(SUM(amount), 0)::text AS total FROM ledger_entries ' +
        'WHERE wallet_id = $1 GROUP BY bucket', [walletId]);
      return mapBalances(rows);
    },
    async getPaymentEntries(walletId, paymentId) {
      const { rows } = await client.query(
        `SELECT ${ENTRY_COLUMNS} FROM ledger_entries WHERE wallet_id = $1 AND payment_id = $2 ORDER BY seq`,
        [walletId, paymentId]);
      return rows.map(mapEntry);
    },
    async getTopUpByReference(walletId, reference) {
      const { rows } = await client.query(
        `SELECT ${ENTRY_COLUMNS} FROM ledger_entries ` +
        "WHERE wallet_id = $1 AND reference = $2 AND entry_type = 'TOPUP'",
        [walletId, reference]);
      return rows[0] ? mapEntry(rows[0]) : null;
    },
    async addEntry(spec) {
      const { rows } = await client.query(
        'INSERT INTO ledger_entries ' +
        '(id, wallet_id, payment_id, refund_request_id, reference, amount, bucket, entry_type, reason, created_at) ' +
        'VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ' +
        `RETURNING ${ENTRY_COLUMNS}`,
        [spec.id, spec.walletId, spec.paymentId, spec.refundRequestId || null, spec.reference,
          formatCents(spec.amountCents), spec.bucket, spec.entryType, spec.reason, spec.createdAt]);
      return mapEntry(rows[0]);
    },
    async addAudit(spec) {
      await client.query(
        'INSERT INTO audit_log ' +
        '(id, actor_id, action, entity_type, entity_id, ledger_entry_id, reason, old_value, new_value, at) ' +
        'VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
        [spec.id, spec.actorId, spec.action, spec.entityType, spec.entityId, spec.ledgerEntryId,
          spec.reason, spec.oldValue, spec.newValue, spec.at]);
    }
  };
}

class PgStore {
  constructor({ pool }) {
    if (!pool) {
      throw new Error('PgStore requires a pg.Pool');
    }
    this.pool = pool;
  }

  async transaction(walletIds, fn) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const ids = [...new Set(walletIds)].sort();
      if (ids.length > 0) {
        // Row locks taken in a fixed order (no deadlocks). READ COMMITTED means every
        // later statement sees what the previous lock holder committed.
        await client.query('SELECT id FROM wallets WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [ids]);
      }
      const result = await fn(makeTx(client));
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // connection already broken; the original error is what matters
      }
      throw translateError(err);
    } finally {
      client.release();
    }
  }

  async createWallet({ id, userId, currency }) {
    try {
      await this.pool.query(
        'INSERT INTO wallets (id, user_id, currency) VALUES ($1, $2, $3) ON CONFLICT (user_id) DO NOTHING',
        [id, userId, currency]);
    } catch (err) {
      if (err && err.code === '23503') {
        throw new WalletError('USER_NOT_FOUND', 'User not found', { userId });
      }
      throw err;
    }
    return this.findWalletByUserId(userId);
  }

  async findWalletByUserId(userId) {
    const { rows } = await this.pool.query(
      'SELECT id, user_id, currency FROM wallets WHERE user_id = $1', [userId]);
    return rows[0] ? { id: rows[0].id, userId: rows[0].user_id, currency: rows[0].currency.trim() } : null;
  }

  async getWalletById(walletId) {
    const { rows } = await this.pool.query(
      'SELECT id, user_id, currency FROM wallets WHERE id = $1', [walletId]);
    return rows[0] ? { id: rows[0].id, userId: rows[0].user_id, currency: rows[0].currency.trim() } : null;
  }

  async getBalances(walletId) {
    const { rows } = await this.pool.query(
      'SELECT bucket, COALESCE(SUM(amount), 0)::text AS total FROM ledger_entries ' +
      'WHERE wallet_id = $1 GROUP BY bucket', [walletId]);
    return mapBalances(rows);
  }

  async findTopUpByReference(walletId, reference) {
    const { rows } = await this.pool.query(
      `SELECT ${ENTRY_COLUMNS} FROM ledger_entries ` +
      "WHERE wallet_id = $1 AND reference = $2 AND entry_type = 'TOPUP'",
      [walletId, reference]);
    return rows[0] ? mapEntry(rows[0]) : null;
  }

  async listEntries(walletId, { limit, offset }) {
    const page = await this.pool.query(
      `SELECT ${ENTRY_COLUMNS} FROM ledger_entries WHERE wallet_id = $1 ORDER BY seq DESC LIMIT $2 OFFSET $3`,
      [walletId, limit, offset]);
    const count = await this.pool.query(
      'SELECT COUNT(*)::int AS n FROM ledger_entries WHERE wallet_id = $1', [walletId]);
    return { entries: page.rows.map(mapEntry), total: count.rows[0].n };
  }

  async countAuditsForWallet(walletId) {
    const { rows } = await this.pool.query(
      'SELECT COUNT(*)::int AS n FROM audit_log a JOIN ledger_entries l ON l.id = a.ledger_entry_id ' +
      'WHERE l.wallet_id = $1', [walletId]);
    return rows[0].n;
  }
}

module.exports = { PgStore };
