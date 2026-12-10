'use strict';

const { WalletError, isValidReference, money } = require('../wallet');
const { ApiError } = require('./http-errors');

const TOPUP_METHODS = Object.freeze(['card', 'agent_cash']);

function parseIntParam(raw, name, fallback, min, max) {
  if (raw === undefined) {
    return fallback;
  }
  if (typeof raw !== 'string' || !/^\d{1,9}$/.test(raw)) {
    throw new ApiError(400, 'INVALID_PAGINATION', `${name} must be an integer between ${min} and ${max}`);
  }
  const value = Number(raw);
  if (value < min || value > max) {
    throw new ApiError(400, 'INVALID_PAGINATION', `${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

// Handlers receive { user, query, body, headers } and return { status, body }.
// They know nothing about Express, which keeps them trivial to test.
function createWalletHandlers({ walletService, cardGateway }) {
  // The wallet is ALWAYS derived from the authenticated user. No wallet id or
  // user id from the request is ever used for reads (US-04: only own data).
  async function requireOwnWallet(user) {
    const wallet = await walletService.getWalletByUserId(user.userId);
    if (!wallet) {
      throw new WalletError('WALLET_NOT_FOUND', 'Wallet not found');
    }
    return wallet;
  }

  async function getBalance({ user }) {
    const wallet = await requireOwnWallet(user);
    return { status: 200, body: await walletService.getBalance(wallet.id) };
  }

  async function getTransactions({ user, query }) {
    const limit = parseIntParam(query.limit, 'limit', 50, 1, 200);
    const offset = parseIntParam(query.offset, 'offset', 0, 0, 1000000000);
    const wallet = await requireOwnWallet(user);
    const history = await walletService.getHistory(wallet.id, { limit, offset });
    return {
      status: 200,
      body: {
        walletId: history.walletId,
        entries: history.entries,
        pagination: { limit: history.limit, offset: history.offset, total: history.total }
      }
    };
  }

  async function createTopUp({ user, headers, body }) {
    const reference = headers['idempotency-key'];
    if (typeof reference !== 'string' || reference.length === 0) {
      throw new ApiError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'The Idempotency-Key header is required');
    }
    if (!isValidReference(reference)) {
      throw new WalletError('INVALID_REFERENCE', 'Idempotency-Key must be 1-100 characters from A-Z a-z 0-9 . _ : -');
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw new ApiError(400, 'INVALID_BODY', 'Request body must be a JSON object');
    }
    const amount = money.formatCents(money.toPositiveCents(body.amount));
    const method = body.method;
    if (!TOPUP_METHODS.includes(method)) {
      throw new ApiError(400, 'INVALID_METHOD', `method must be one of: ${TOPUP_METHODS.join(', ')}`);
    }

    let wallet;
    if (method === 'card') {
      if (body.customerUserId !== undefined) {
        throw new ApiError(400, 'INVALID_BODY', 'customerUserId is only allowed with method agent_cash');
      }
      wallet = await requireOwnWallet(user);
    } else {
      if (user.role !== 'AGENT') {
        throw new ApiError(403, 'FORBIDDEN', 'Only agents can top up with agent_cash');
      }
      if (typeof body.customerUserId !== 'string') {
        throw new ApiError(400, 'INVALID_BODY', 'customerUserId is required with method agent_cash');
      }
      wallet = await walletService.getWalletByUserId(body.customerUserId);
      if (!wallet) {
        throw new WalletError('WALLET_NOT_FOUND', 'Customer wallet not found');
      }
    }

    // A retried request must never charge the card twice: only call the
    // gateway when this Idempotency-Key has not already produced a top-up.
    if (method === 'card') {
      const existing = await walletService.findTopUp(wallet.id, reference);
      if (!existing) {
        const charge = await cardGateway.charge({ amount, cardToken: body.cardToken, reference });
        if (!charge.approved) {
          throw new ApiError(422, 'TOPUP_DECLINED', charge.reason || 'Card was declined');
        }
      }
    }

    const result = await walletService.topUp({
      walletId: wallet.id,
      amount,
      reference,
      method: method === 'card' ? 'card' : `agent cash, agent ${user.userId}`,
      actorId: user.userId
    });
    return {
      status: result.duplicate ? 200 : 201,
      body: { topUp: result.topUp, balance: result.balance, duplicate: result.duplicate }
    };
  }

  return { getBalance, getTransactions, createTopUp };
}

module.exports = { createWalletHandlers, TOPUP_METHODS };
