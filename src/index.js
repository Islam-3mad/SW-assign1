const express = require('express');
const app = express();
const PORT = process.env.PORT || 3000;

app.get('/', (req, res) => {
  res.json({
    status: 'ok',
    message: 'PayLink is running',
    dbHost: process.env.DB_HOST || 'not-configured'
  });
});

async function mountWallet() {
  const { Pool } = require('pg');
  const { WalletService, PgStore, ensureSystemAccounts } = require('./wallet');
  const {
    createWalletRouter,
    StaticTokenAuthenticator,
    SimulatedCardGateway
  } = require('./wallet-api');

  const pool = new Pool({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME
  });

  const accounts = await ensureSystemAccounts(pool);

  const walletService = new WalletService({
    store: new PgStore({ pool }),
    ...accounts
  });

  // Mount Accounts and Authentication
  const authenticator = require('./accounts/router').mountAccounts(
    app,
    pool,
    new StaticTokenAuthenticator(
      JSON.parse(process.env.WALLET_TOKENS || '{}')
    )
  );

  // OpenAPI documentation
  app.get('/openapi.json', (req, res) => {
    res.json(require('./openapi.json'));
  });

  // Wallet API
  app.use('/wallet', createWalletRouter({
    walletService,
    authenticator,
    cardGateway: new SimulatedCardGateway()
  }));

  // Payment API
  const { createPaymentRouter } = require('./payment-api');
  const { getRuntime } = require('./payment/runtime');

  app.use('/payments', createPaymentRouter({
    paymentService: getRuntime().service,
    authenticator
  }));
}

// Biller callbacks (TopUpNet)
async function mountBillerCallbacks() {
  if (!process.env.PAYMENT_PORT) return;

  const path = require('node:path');
  const { Pool } = require('pg');
  const { BillerFactory } = require('./billers/factory');
  const { CallbackHandler, PgCallbackLog } = require('./billers/callbacks');
  const { createCallbackRouter } = require('./billers/callback-router');
  const { settingsFromEnv } = require('./shared/settings');

  const settings = settingsFromEnv();

  const pool = new Pool({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME
  });

  const payments = require(
    path.resolve(__dirname, process.env.PAYMENT_PORT)
  ).create();

  const handler = new CallbackHandler({
    factory: new BillerFactory(settings),
    payments,
    callbackLog: new PgCallbackLog(pool)
  });

  app.use('/callbacks', createCallbackRouter({
    handler,
    settings
  }));
}

if (require.main === module) {
  mountWallet()
    .then(mountBillerCallbacks)
    .then(() => {
      app.listen(PORT, () => {
        console.log(`Server running on port ${PORT}`);
      });
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

module.exports = app;