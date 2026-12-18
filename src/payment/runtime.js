'use strict';

// Builds the real PaymentService from env.
// One instance per process, shared by the API and callbacks.

const path = require('node:path');
const { Pool } = require('pg');
const { WalletService, PgStore, SYSTEM_USER_ID, PAYLINK_WALLET_ID } = require('../wallet');
const { BillerFactory } = require('../billers/factory');
const { buildBus } = require('../shared/bus');
const { settingsFromEnv } = require('../shared/settings');
const { FeeCalculator } = require('./fees');
const { LimitsChecker } = require('./limits');
const { PaymentService } = require('./payment-service');
const { PgPaymentStore } = require('./stores/pg-store');

let runtime;

function getRuntime() {
  if (runtime) return runtime;

  const settings = settingsFromEnv();

  const rules = require(
    path.resolve(
      process.env.PAYMENT_RULES_FILE ||
      path.join(__dirname, 'rules.json')
    )
  );

  const pool = new Pool({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME
  });

  const store = new PgPaymentStore({ pool });
  const factory = new BillerFactory(settings);

  const service = new PaymentService({
    wallet: new WalletService({
      store: new PgStore({ pool }),
      systemActorId: SYSTEM_USER_ID,
      payLinkWalletId: PAYLINK_WALLET_ID
    }),

    store,

    fees: new FeeCalculator(rules),

    limits: new LimitsChecker(rules.limits),

    billers: factory,

    checkBiller: async (code) => {
      const { rows } = await pool.query(
        'SELECT active FROM biller_catalog WHERE code=$1',
        [code]
      );

      return Boolean(
        rows[0] &&
        rows[0].active &&
        factory.names().includes(code)
      );
    },

    bus: buildBus(settings),

    billerTimeoutMs: settings.timeoutMs,

    levelOf: async (customerId) => {
      const { rows } = await pool.query(
        'SELECT verification_level FROM users WHERE id = $1',
        [customerId]
      );

      return rows[0]
        ? rows[0].verification_level
        : 'BASIC';
    }
  });

  runtime = { service, store };

  return runtime;
}

module.exports = { getRuntime };