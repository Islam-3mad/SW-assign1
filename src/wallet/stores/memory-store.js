'use strict';

// In-memory store used for tests and local development. It implements the same
// contract as PgStore: transaction(walletIds, fn) locks the given wallets,
// stages writes, and commits them atomically only if fn succeeds.

const { WalletError } = require('../errors');

const ONCE_PER_PAYMENT = new Set(['HOLD', 'CHARGE', 'RELEASE', 'FEE', 'COMMISSION']);

// Yield to the event loop so concurrent operations really interleave
// (this is what makes the concurrency tests meaningful).
const tick = () => new Promise((resolve) => setImmediate(resolve));

function sumBalances(entries) {
  let availableCents = 0;
  let heldCents = 0;
  for (const entry of entries) {
    if (entry.bucket === 'AVAILABLE') {
      availableCents += entry.amountCents;
    } else {
      heldCents += entry.amountCents;
    }
  }
  return { availableCents, heldCents };
}

class MemoryStore {
  // unsafeNoLock exists ONLY to prove in a test that the concurrency tests can
  // detect a missing lock. Never use it elsewhere.
  constructor({ unsafeNoLock = false } = {}) {
    this.unsafeNoLock = unsafeNoLock;
    this.wallets = new Map();
    this.walletIdByUser = new Map();
    this.entries = [];
    this.audits = [];
    this.seq = 0;
    this.tails = new Map();
  }

  // ---- unit of work ----------------------------------------------------

  async transaction(walletIds, fn) {
    const ids = [...new Set(walletIds)].sort();
    const releases = this.unsafeNoLock ? [] : await this._lock(ids);
    try {
      const staged = { entries: [], audits: [] };
      const result = await fn(this._makeTx(staged));
      for (const entry of staged.entries) {
        this.seq += 1;
        this.entries.push(Object.freeze({ ...entry, seq: this.seq }));
      }
      for (const audit of staged.audits) {
        this.audits.push(Object.freeze({ ...audit }));
      }
      return result;
    } finally {
      for (const release of releases) {
        release();
      }
    }
  }

  // Locks are always taken in sorted order, which prevents deadlocks.
  async _lock(ids) {
    const releases = [];
    for (const id of ids) {
      const previous = this.tails.get(id) || Promise.resolve();
      let release;
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      const tail = previous.then(() => gate);
      this.tails.set(id, tail);
      await previous;
      releases.push(() => {
        release();
        if (this.tails.get(id) === tail) {
          this.tails.delete(id);
        }
      });
    }
    return releases;
  }

  _makeTx(staged) {
    const store = this;
    const visible = (walletId) =>
      store.entries.filter((e) => e.walletId === walletId)
        .concat(staged.entries.filter((e) => e.walletId === walletId));
    return {
      async getWallet(walletId) {
        await tick();
        const wallet = store.wallets.get(walletId);
        return wallet ? { ...wallet } : null;
      },
      async getBalances(walletId) {
        await tick();
        return sumBalances(visible(walletId));
      },
      async getPaymentEntries(walletId, paymentId) {
        await tick();
        return visible(walletId).filter((e) => e.paymentId === paymentId).map((e) => ({ ...e }));
      },
      async getTopUpByReference(walletId, reference) {
        await tick();
        const found = visible(walletId).find((e) => e.entryType === 'TOPUP' && e.reference === reference);
        return found ? { ...found } : null;
      },
      async addEntry(spec) {
        await tick();
        if (ONCE_PER_PAYMENT.has(spec.entryType) && spec.paymentId) {
          const clash = visible(spec.walletId).some((e) =>
            e.paymentId === spec.paymentId && e.entryType === spec.entryType && e.bucket === spec.bucket);
          if (clash) {
            throw new WalletError('DUPLICATE_OPERATION', 'This operation was already recorded', {
              paymentId: spec.paymentId, entryType: spec.entryType
            });
          }
        }
        const entry = { ...spec };
        staged.entries.push(entry);
        return { ...entry };
      },
      async addAudit(spec) {
        await tick();
        staged.audits.push({ ...spec });
      }
    };
  }

  // ---- reads / wallet creation (no transaction needed) ------------------

  async createWallet({ id, userId, currency }) {
    const existingId = this.walletIdByUser.get(userId);
    if (existingId) {
      return { ...this.wallets.get(existingId) };
    }
    const wallet = { id, userId, currency };
    this.wallets.set(id, wallet);
    this.walletIdByUser.set(userId, id);
    return { ...wallet };
  }

  async findWalletByUserId(userId) {
    await tick();
    const id = this.walletIdByUser.get(userId);
    return id ? { ...this.wallets.get(id) } : null;
  }

  async getWalletById(walletId) {
    await tick();
    const wallet = this.wallets.get(walletId);
    return wallet ? { ...wallet } : null;
  }

  async getBalances(walletId) {
    await tick();
    return sumBalances(this.entries.filter((e) => e.walletId === walletId));
  }

  async findTopUpByReference(walletId, reference) {
    await tick();
    const found = this.entries.find((e) =>
      e.walletId === walletId && e.entryType === 'TOPUP' && e.reference === reference);
    return found ? { ...found } : null;
  }

  async listEntries(walletId, { limit, offset }) {
    await tick();
    const all = this.entries.filter((e) => e.walletId === walletId).sort((a, b) => b.seq - a.seq);
    return { entries: all.slice(offset, offset + limit).map((e) => ({ ...e })), total: all.length };
  }

  // Used by tests to check "every ledger entry has exactly one audit record".
  async countAuditsForWallet(walletId) {
    const ids = new Set(this.entries.filter((e) => e.walletId === walletId).map((e) => e.id));
    return this.audits.filter((a) => ids.has(a.ledgerEntryId)).length;
  }
}

module.exports = { MemoryStore };
