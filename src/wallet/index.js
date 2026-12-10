'use strict';

const { WalletService, BUCKET, ENTRY_TYPE, isValidReference } = require('./wallet-service');
const { MemoryStore } = require('./stores/memory-store');
const { PgStore } = require('./stores/pg-store');
const { WalletError, CODES } = require('./errors');
const money = require('./money');
const { ensureSystemAccounts, SYSTEM_USER_ID, PAYLINK_USER_ID, PAYLINK_WALLET_ID } = require('./bootstrap');

module.exports = {
  WalletService,
  MemoryStore,
  PgStore,
  WalletError,
  CODES,
  BUCKET,
  ENTRY_TYPE,
  isValidReference,
  money,
  ensureSystemAccounts,
  SYSTEM_USER_ID,
  PAYLINK_USER_ID,
  PAYLINK_WALLET_ID
};
