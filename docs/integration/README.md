# Biller Integration, Background Jobs & DevOps (Islam)

| Path | What it is |
|---|---|
| `src/billers/` | `BillerAdapter` contract, `BillerFactory` (auto-discovers `adapters/*.js`), callbacks, re-query job, Express callback route |
| `src/billers/adapters/` | `electroco.js` (API v1 + v2), `aquaco.js` (XML), `topupnet.js` (async + callback) |
| `src/reconciliation/` | settlement-file reconciler + event consumer |
| `src/notifications/` | providers, `NotificationService` (retry), `NotificationObserver` |
| `src/shared/` | settings (env), events, event bus (in-memory + Redis Streams), logger, `dev-payment-port.js` |
| `src/worker.js` | background process: `node src/worker.js` |
| `mocks/` | the three mock billers with failure modes + settlement file |
| `db/integration-schema.sql` | `biller_callbacks`, `notification_deliveries` |
| `scripts/` | `deploy.sh`, `healthcheck.sh`, `rollback.sh` |

## Run

```bash
docker compose up --build     # app, worker, db, redis, 3 mock billers
npm ci && npm run test:coverage
```

## Contract with the payment owner (Sabir)

Amounts are **integer cents**, like the wallet module. The amount sent to a biller is the bill amount, never the fee.
The payment reference is the idempotency key sent to every biller.

**Adapter calls (Sabir calls these):** `inquire(fields)`, `pay(paymentRef, amountCents, fields)`, `queryStatus(paymentRef)`,
all through `new BillerFactory(settings).get('electroco')`. They never throw for biller problems. Result `status`:

| status | meaning | wallet action (Sabir decides) |
|---|---|---|
| `SUCCESS` | biller confirmed | capture the hold |
| `FAILED` | biller refused for sure (`reason` is a stable code, `errorCode` is the biller's) | release the hold |
| `PENDING` | TopUpNet "accepted", final answer comes by callback | keep held |
| `UNKNOWN` | timeout / unreadable / 5xx | keep held, never refund |

**Port Sabir implements** (module exporting `create()`; set `PAYMENT_PORT=./payment/port` relative to `src/`):
`applyBillerResult(paymentRef, result, source)` (must be idempotent; source = `callback|requery|reconciliation`),
`listUnknown()` -> `[{paymentRef, biller, unknownSince(ms)}]`, `listForSettlement(biller, day)` -> `[{paymentRef, biller, amountCents, state}]`.
**Contact lookup** (Accounts/Wallet side, `CONTACT_LOOKUP`): `getContact(customerId)` -> `{phone, email, pushToken} | null`.

**Events Sabir publishes after the state change is committed** (`src/shared/events.js`, use the same `buildBus(settings)`):
`PaymentCompleted`, `PaymentFailed` (with `reason` = `AMOUNT_EXCEEDS_BILL`, `ACCOUNT_NOT_FOUND`, `BILLER_REFUSED`, ...), `PaymentUnknown`.
Amounts are decimal strings. We publish `ReconciliationCompleted` and consume `SettlementFileReceived`.

## Hard cases covered here

| # | Case | Test |
|---|---|---|
| 2 | ElectroCo slow -> Unknown, found later | `tests/biller-integration/electroco.test.js` "HARD CASE 2" |
| 3 | AquaCo refuses with a code -> FAILED + clear reason | `aquaco.test.js` "HARD CASE 3", `notifications.test.js` |
| 5 | SMS down, payment completes, 3 retries, undelivered | `notifications.test.js` "HARD CASE 5" |
| 6 | TopUpNet callback twice | `callbacks.test.js` + `end-to-end.test.js` "HARD CASE 6" |
| 7 | Settlement lists a Failed payment | `reconciliation.test.js` "HARD CASE 7" |
| 8 | New biller = new file + config | `factory-and-bus.test.js` "HARD CASE 8" |

Cases 1 and 4 belong to Sabir and Mohand. Tests here use `tests/biller-integration/helpers.js::FakePayments` instead of the real service.

## Demo switches

```bash
curl -X POST localhost:9001/admin/mode -d '{"mode":"delay","delaySeconds":12}'   # ElectroCo answers in 12 s -> Unknown
curl -X POST localhost:9001/admin/mode -d '{"mode":"refuse"}'                    # refuse (also aquaco on 9002)
# TopUpNet modes: success | fail | duplicate | refuse | no_callback
curl -X POST localhost:9003/admin/mode -d '{"mode":"duplicate"}'
curl 'localhost:9001/settlement?extra=P-77:100.00&omit=P-1'                      # settlement file for reconciliation
SMS_PROVIDER=down                                                                 # worker env: SMS provider is down
```

## Switching ElectroCo to API v2

`BILLER_ELECTROCO_API_VERSION=2` and `BILLER_ELECTROCO_SECRET=<shared secret>`. See `docs/change-request-electroco-v2.md`.

## Configuration

`BILLER_TIMEOUT_MS` (10000), `REQUERY_DELAYS_SECONDS` (60,300,900), `NOTIFICATION_MAX_RETRIES` (3), `NOTIFICATION_RETRY_DELAY_MS`,
`CALLBACK_BASE_URL`, `REDIS_URL` (unset = in-memory bus), `REPORT_DIR`, `BILLER_<NAME>_URL|SECRET|CALLBACK_TOKEN|API_VERSION`.
