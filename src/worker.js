'use strict';

// Background worker: consumes events, runs re-queries, reconciles, notifies.   node src/worker.js
// The two team-owned ports are loaded from env so this module never imports other members' code:
//   PAYMENT_PORT=./path/relative/to/src   (module exporting create() -> payment port)
//   CONTACT_LOOKUP=./path/relative/to/src (module exporting create() -> { getContact })

const path = require('node:path');
const { BillerFactory } = require('./billers/factory');
const { RequeryScheduler } = require('./billers/requery');
const { Reconciler, ReconciliationConsumer } = require('./reconciliation/reconciler');
const { NotificationService, NotificationObserver, PgDeliveryLog } = require('./notifications/service');
const { providersFromEnv } = require('./notifications/providers');
const { buildBus } = require('./shared/bus');
const { settingsFromEnv, ConfigError } = require('./shared/settings');
const { TYPES } = require('./shared/events');

function buildWorker({ settings, bus, payments, contacts, providers, deliveryLog, sleeper, now }) {
  const factory = new BillerFactory(settings);
  const scheduler = new RequeryScheduler({ factory, payments, delaysSeconds: settings.requeryDelaysSeconds, now });
  bus.subscribe(TYPES.PAYMENT_UNKNOWN, (event) => scheduler.onPaymentUnknown(event));
  const service = new NotificationService({
    providers, contacts, deliveryLog, sleeper, maxRetries: settings.notificationMaxRetries, retryDelayMs: settings.notificationRetryDelayMs
  });
  new NotificationObserver(service).attach(bus);
  const consumer = new ReconciliationConsumer({ reconciler: new Reconciler({ payments }), bus, reportDir: settings.reportDir });
  bus.subscribe(TYPES.SETTLEMENT_FILE_RECEIVED, (event) => consumer.onSettlementFile(event));
  return {
    scheduler,
    async tick(blockMs = 1000) {
      await bus.poll(blockMs);
      await scheduler.runDue();
    }
  };
}

function loadPort(envName) {
  const target = process.env[envName];
  if (!target) throw new ConfigError(`${envName} must be set to a module path relative to src/`);
  return require(path.resolve(__dirname, target)).create();
}

async function main() {
  const settings = settingsFromEnv();
  const deliveryLog = process.env.DB_HOST ? new PgDeliveryLog(new (require('pg').Pool)({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 5432),
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME
  })) : undefined;
  const worker = buildWorker({
    settings, bus: buildBus(settings), payments: loadPort('PAYMENT_PORT'), contacts: loadPort('CONTACT_LOOKUP'),
    providers: providersFromEnv(), deliveryLog
  });
  console.log(`worker started, recovered ${await worker.scheduler.recover()} unknown payments`);
  for (;;) {
    await worker.tick();
    if (!settings.redisUrl) await new Promise((r) => setTimeout(r, 1000)); // in-memory bus never blocks
  }
}

if (require.main === module) {
  main().catch((err) => { console.error(err); process.exit(1); });
}

module.exports = { buildWorker };
