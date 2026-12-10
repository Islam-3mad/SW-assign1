const express = require('express');
const app = express();
const PORT = process.env.PORT || 3000;

app.get('/', (req, res) => {
  res.json({
    status: 'ok',
    message: 'Empty App is running',
    dbHost: process.env.DB_HOST || 'not-configured'
  });
});

async function mountWallet() {
  const { Pool } = require('pg');
  const { WalletService, PgStore, ensureSystemAccounts } = require('./wallet');
  const { createWalletRouter, StaticTokenAuthenticator, SimulatedCardGateway } = require('./wallet-api');

  const pool = new Pool({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME
  });
  const accounts = await ensureSystemAccounts(pool);
  const walletService = new WalletService({ store: new PgStore({ pool }), ...accounts });
  // Demo tokens until the team's real login exists (Q-22). Format: {"token":{"userId":"...","role":"CUSTOMER"}}
  const authenticator = new StaticTokenAuthenticator(JSON.parse(process.env.WALLET_TOKENS || '{}'));
  app.use('/wallet', createWalletRouter({
    walletService, authenticator, cardGateway: new SimulatedCardGateway()
  }));
}

if (require.main === module) {
  mountWallet()
    .then(() => app.listen(PORT, () => console.log(`Server running on port ${PORT}`)))
    .catch((err) => { console.error(err); process.exit(1); });
}

module.exports = app;
