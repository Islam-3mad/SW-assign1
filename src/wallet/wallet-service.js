'use strict';

const crypto = require('node:crypto');
const { WalletError } = require('./errors');
const { toCents, toPositiveCents, formatCents } = require('./money');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REFERENCE_RE = /^[A-Za-z0-9._:-]{1,100}$/;

const BUCKET = Object.freeze({ AVAILABLE: 'AVAILABLE', HELD: 'HELD' });
const ENTRY_TYPE = Object.freeze({
  TOPUP: 'TOPUP',
  HOLD: 'HOLD',
  RELEASE: 'RELEASE',
  CHARGE: 'CHARGE',
  FEE: 'FEE',
  COMMISSION: 'COMMISSION',
  REFUND: 'REFUND',
  REVERSAL: 'REVERSAL'
});

function assertId(value, field) {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw new WalletError('INVALID_ID', `${field} must be a UUID`, { field });
  }
}

function isValidReference(value) {
  return typeof value === 'string' && REFERENCE_RE.test(value);
}

function assertReference(value) {
  if (!isValidReference(value)) {
    throw new WalletError(
      'INVALID_REFERENCE',
      'reference must be 1-100 characters from A-Z a-z 0-9 . _ : -',
      { field: 'reference' }
    );
  }
}

// The hold state of one payment on the paying wallet is derived from the
// ledger itself, so the ledger stays the single source of truth.
function deriveHold(entries) {
  const hold = entries.find((e) => e.entryType === ENTRY_TYPE.HOLD && e.bucket === BUCKET.HELD);
  if (!hold) {
    return null;
  }
  const charged = entries.some((e) => e.entryType === ENTRY_TYPE.CHARGE);
  const released = entries.some((e) => e.entryType === ENTRY_TYPE.RELEASE && e.bucket === BUCKET.HELD);
  let status = 'HELD';
  if (charged) {
    status = 'CAPTURED';
  } else if (released) {
    status = 'RELEASED';
  }
  return { amountCents: hold.amountCents, status };
}

function serializeEntry(entry) {
  return {
    id: entry.id,
    walletId: entry.walletId,
    paymentId: entry.paymentId,
    reference: entry.reference,
    type: entry.entryType,
    bucket: entry.bucket,
    amount: formatCents(entry.amountCents),
    reason: entry.reason,
    createdAt: new Date(entry.createdAt).toISOString()
  };
}

function balanceView(wallet, balances) {
  return {
    walletId: wallet.id,
    currency: wallet.currency,
    available: formatCents(balances.availableCents),
    held: formatCents(balances.heldCents)
  };
}

class WalletService {
  constructor({ store, payLinkWalletId, systemActorId, clock, idGenerator }) {
    if (!store) {
      throw new Error('WalletService requires a store');
    }
    assertId(payLinkWalletId, 'payLinkWalletId');
    assertId(systemActorId, 'systemActorId');
    this.store = store;
    this.payLinkWalletId = payLinkWalletId;
    this.systemActorId = systemActorId;
    this.clock = clock || (() => new Date());
    this.idGenerator = idGenerator || (() => crypto.randomUUID());
  }

  // ---- wallets ---------------------------------------------------------

  async createWallet({ userId, currency = 'EGP' }) {
    assertId(userId, 'userId');
    if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) {
      throw new WalletError('INVALID_CURRENCY', 'currency must be a 3-letter code', { field: 'currency' });
    }
    return this.store.createWallet({ id: this.idGenerator(), userId, currency });
  }

  async getWalletByUserId(userId) {
    assertId(userId, 'userId');
    return this.store.findWalletByUserId(userId);
  }

  async getBalance(walletId) {
    assertId(walletId, 'walletId');
    const wallet = await this._requireWallet(walletId);
    const balances = await this.store.getBalances(walletId);
    return balanceView(wallet, balances);
  }

  async getHistory(walletId, { limit = 50, offset = 0 } = {}) {
    assertId(walletId, 'walletId');
    if (!Number.isInteger(limit) || limit < 1 || limit > 200 || !Number.isInteger(offset) || offset < 0) {
      throw new WalletError('INVALID_PAGINATION', 'limit must be 1-200 and offset must be >= 0');
    }
    await this._requireWallet(walletId);
    const { entries, total } = await this.store.listEntries(walletId, { limit, offset });
    return { walletId, entries: entries.map(serializeEntry), total, limit, offset };
  }

  async findTopUp(walletId, reference) {
    assertId(walletId, 'walletId');
    assertReference(reference);
    const entry = await this.store.findTopUpByReference(walletId, reference);
    return entry ? serializeEntry(entry) : null;
  }

  // ---- money movements -------------------------------------------------

  async topUp({ walletId, amount, reference, method = 'unspecified', actorId }) {
    assertId(walletId, 'walletId');
    const cents = toPositiveCents(amount);
    assertReference(reference);
    const actor = this._actor(actorId);
    const now = this.clock();

    return this.store.transaction([walletId], async (tx) => {
      const wallet = await this._requireWalletTx(tx, walletId);
      const existing = await tx.getTopUpByReference(walletId, reference);
      if (existing) {
        if (existing.amountCents !== cents) {
          throw new WalletError(
            'DUPLICATE_REFERENCE_CONFLICT',
            'This reference was already used with a different amount',
            { reference }
          );
        }
        return {
          duplicate: true,
          topUp: serializeEntry(existing),
          balance: balanceView(wallet, await tx.getBalances(walletId))
        };
      }
      const entry = await this._post(tx, {
        walletId,
        reference,
        amountCents: cents,
        bucket: BUCKET.AVAILABLE,
        entryType: ENTRY_TYPE.TOPUP,
        reason: `Top-up (${String(method).slice(0, 30)})`
      }, actor, 'WALLET_TOPUP', now);
      return {
        duplicate: false,
        topUp: serializeEntry(entry),
        balance: balanceView(wallet, await tx.getBalances(walletId))
      };
    });
  }

  async hold({ walletId, paymentId, amount, actorId }) {
    assertId(walletId, 'walletId');
    assertId(paymentId, 'paymentId');
    const cents = toPositiveCents(amount);
    const actor = this._actor(actorId);
    const now = this.clock();

    return this.store.transaction([walletId], async (tx) => {
      const wallet = await this._requireWalletTx(tx, walletId);
      const existing = deriveHold(await tx.getPaymentEntries(walletId, paymentId));
      if (existing) {
        if (existing.amountCents !== cents) {
          throw new WalletError(
            'HOLD_CONFLICT',
            'A hold for this payment already exists with a different amount',
            { paymentId }
          );
        }
        return this._holdView(tx, wallet, paymentId, existing.status, existing.amountCents, true);
      }

      const balances = await tx.getBalances(walletId);
      if (balances.availableCents < cents) {
        throw new WalletError('INSUFFICIENT_FUNDS', 'Insufficient available balance', {
          available: formatCents(balances.availableCents),
          required: formatCents(cents)
        });
      }
      const reason = 'Hold funds for payment';
      await this._post(tx, {
        walletId, paymentId, amountCents: 0 - cents, bucket: BUCKET.AVAILABLE, entryType: ENTRY_TYPE.HOLD, reason
      }, actor, 'WALLET_HOLD', now);
      await this._post(tx, {
        walletId, paymentId, amountCents: cents, bucket: BUCKET.HELD, entryType: ENTRY_TYPE.HOLD, reason
      }, actor, 'WALLET_HOLD', now);
      return this._holdView(tx, wallet, paymentId, 'HELD', cents, false);
    });
  }

  // Confirms the charge for a held payment. feeAmount and commissionAmount are
  // the already-calculated values (decided by PaymentService), recorded as is.
  async capture({ walletId, paymentId, feeAmount = '0.00', commissionAmount = '0.00', agentWalletId = null, actorId }) {
    assertId(walletId, 'walletId');
    assertId(paymentId, 'paymentId');
    const fee = toCents(feeAmount, 'feeAmount');
    const commission = toCents(commissionAmount, 'commissionAmount');
    if (agentWalletId !== null && agentWalletId !== undefined) {
      assertId(agentWalletId, 'agentWalletId');
    }
    if (commission > fee) {
      throw new WalletError('INVALID_FEE', 'commissionAmount cannot exceed feeAmount');
    }
    if (commission > 0 && !agentWalletId) {
      throw new WalletError('INVALID_FEE', 'agentWalletId is required when commissionAmount > 0');
    }
    const actor = this._actor(actorId);
    const now = this.clock();

    // Only the paying wallet is locked: the other wallets only receive credits
    // (the commission debit on the PayLink wallet is covered by the fee credited
    // in the same transaction), so there is no hot-row contention on PayLink's wallet.
    return this.store.transaction([walletId], async (tx) => {
      const wallet = await this._requireWalletTx(tx, walletId);
      const hold = deriveHold(await tx.getPaymentEntries(walletId, paymentId));
      if (!hold) {
        throw new WalletError('HOLD_NOT_FOUND', 'No hold exists for this payment', { paymentId });
      }
      if (hold.status === 'CAPTURED') {
        return this._holdView(tx, wallet, paymentId, 'CAPTURED', hold.amountCents, true);
      }
      if (hold.status === 'RELEASED') {
        throw new WalletError('INVALID_HOLD_STATE', 'The hold was already released', { paymentId });
      }
      if (fee > hold.amountCents) {
        throw new WalletError('INVALID_FEE', 'feeAmount cannot exceed the held total');
      }
      if (fee > 0) {
        await this._requireWalletTx(tx, this.payLinkWalletId);
      }
      if (commission > 0) {
        await this._requireWalletTx(tx, agentWalletId);
      }

      await this._post(tx, {
        walletId, paymentId, amountCents: 0 - hold.amountCents, bucket: BUCKET.HELD,
        entryType: ENTRY_TYPE.CHARGE, reason: 'Charge for completed payment'
      }, actor, 'WALLET_CAPTURE', now);
      if (fee > 0) {
        await this._post(tx, {
          walletId: this.payLinkWalletId, paymentId, amountCents: fee, bucket: BUCKET.AVAILABLE,
          entryType: ENTRY_TYPE.FEE, reason: 'Service fee income'
        }, actor, 'WALLET_FEE', now);
      }
      if (commission > 0) {
        await this._post(tx, {
          walletId: this.payLinkWalletId, paymentId, amountCents: 0 - commission, bucket: BUCKET.AVAILABLE,
          entryType: ENTRY_TYPE.COMMISSION, reason: 'Agent commission paid'
        }, actor, 'WALLET_COMMISSION', now);
        await this._post(tx, {
          walletId: agentWalletId, paymentId, amountCents: commission, bucket: BUCKET.AVAILABLE,
          entryType: ENTRY_TYPE.COMMISSION, reason: 'Agent commission earned'
        }, actor, 'WALLET_COMMISSION', now);
      }
      return this._holdView(tx, wallet, paymentId, 'CAPTURED', hold.amountCents, false);
    });
  }

  async release({ walletId, paymentId, actorId, reason }) {
    assertId(walletId, 'walletId');
    assertId(paymentId, 'paymentId');
    const actor = this._actor(actorId);
    const now = this.clock();
    const text = reason ? `Release hold: ${String(reason).slice(0, 200)}` : 'Release hold';

    return this.store.transaction([walletId], async (tx) => {
      const wallet = await this._requireWalletTx(tx, walletId);
      const hold = deriveHold(await tx.getPaymentEntries(walletId, paymentId));
      if (!hold) {
        throw new WalletError('HOLD_NOT_FOUND', 'No hold exists for this payment', { paymentId });
      }
      if (hold.status === 'RELEASED') {
        return this._holdView(tx, wallet, paymentId, 'RELEASED', hold.amountCents, true);
      }
      if (hold.status === 'CAPTURED') {
        throw new WalletError('INVALID_HOLD_STATE', 'The hold was already captured', { paymentId });
      }
      await this._post(tx, {
        walletId, paymentId, amountCents: 0 - hold.amountCents, bucket: BUCKET.HELD,
        entryType: ENTRY_TYPE.RELEASE, reason: text
      }, actor, 'WALLET_RELEASE', now);
      await this._post(tx, {
        walletId, paymentId, amountCents: hold.amountCents, bucket: BUCKET.AVAILABLE,
        entryType: ENTRY_TYPE.RELEASE, reason: text
      }, actor, 'WALLET_RELEASE', now);
      return this._holdView(tx, wallet, paymentId, 'RELEASED', hold.amountCents, false);
    });
  }

  // ---- internals -------------------------------------------------------

  _actor(actorId) {
    if (actorId === undefined || actorId === null) {
      return this.systemActorId;
    }
    assertId(actorId, 'actorId');
    return actorId;
  }

  async _requireWallet(walletId) {
    const wallet = await this.store.getWalletById(walletId);
    if (!wallet) {
      throw new WalletError('WALLET_NOT_FOUND', 'Wallet not found', { walletId });
    }
    return wallet;
  }

  async _requireWalletTx(tx, walletId) {
    const wallet = await tx.getWallet(walletId);
    if (!wallet) {
      throw new WalletError('WALLET_NOT_FOUND', 'Wallet not found', { walletId });
    }
    return wallet;
  }

  // Every ledger entry gets exactly one audit record in the same transaction (NFR-05).
  async _post(tx, spec, actorId, action, now) {
    const entry = await tx.addEntry({
      id: this.idGenerator(),
      walletId: spec.walletId,
      paymentId: spec.paymentId || null,
      reference: spec.reference || null,
      amountCents: spec.amountCents,
      bucket: spec.bucket,
      entryType: spec.entryType,
      reason: spec.reason,
      createdAt: now
    });
    await tx.addAudit({
      id: this.idGenerator(),
      actorId,
      action,
      entityType: spec.paymentId ? 'payment' : 'wallet',
      entityId: spec.paymentId || spec.walletId,
      ledgerEntryId: entry.id,
      reason: spec.reason,
      oldValue: null,
      newValue: `${formatCents(spec.amountCents)} ${spec.bucket}`,
      at: now
    });
    return entry;
  }

  async _holdView(tx, wallet, paymentId, status, amountCents, alreadyProcessed) {
    return {
      paymentId,
      walletId: wallet.id,
      status,
      amount: formatCents(amountCents),
      alreadyProcessed,
      balance: balanceView(wallet, await tx.getBalances(wallet.id))
    };
  }
}

module.exports = { WalletService, BUCKET, ENTRY_TYPE, isValidReference, assertId, UUID_RE };
