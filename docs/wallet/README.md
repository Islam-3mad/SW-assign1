# PayLink — Mohand's part (Wallet & Ledger) + Mohamed's part (Wallet API & Integration Tests)

This folder is **completely independent of the repo** (no file in the repo was modified). You can run it on its own, and when you want to merge it, follow "Integrating into the repo" below.

## Contents

```
src/wallet/            Mohand's part: WalletService + stores (Memory / Postgres) + errors + money
src/wallet-api/        Mohamed's part: Wallet API (router + handlers + auth + simulated card gateway)
db/wallet-schema.sql   Tables users/wallets/ledger_entries/audit_log + indexes + triggers (append-only)
tests/wallet/          Service tests (the same contract runs on Memory and on Postgres)
tests/wallet-api/      API tests over real HTTP + integration tests with the service
docs/CONTRACT.md       Agreement with Sabir: service functions and error shapes (this is what gets handed over)
docs/TEST-MAP.md       Every test mapped to the User Story it covers
```

## Running the tests

No `npm install` needed (uses the built-in `node:test`):

```bash
node --test
```

Actual result: **82 tests — 80 passed, 0 failed, 2 skipped** (the Postgres test and the Express test skip themselves if `pg` / `express` / `DATABASE_URL` are not available).

### Real Postgres test (must be done before delivery)

```bash
docker compose up -d db          # from the repo root
npm install pg --no-save         # inside this folder
DATABASE_URL=postgres://postgres:postgres@localhost:5433/appdb node --test tests/wallet/wallet-service.pg.test.js
```

This applies `db/wallet-schema.sql` and runs the **same** service tests (including concurrency: two 352.50 requests against 400) on Postgres, and verifies that the triggers prevent updating/deleting the ledger and the audit log.

## The API (Mohamed's part)

All requests: `Authorization: Bearer <token>`. The wallet is determined **from the token only** (no walletId in the request).

| Method | Path | Description |
|---|---|---|
| GET | `/balance` | `{ walletId, currency, available, held }` |
| GET | `/transactions?limit=50&offset=0` | Transactions, newest first: `{ walletId, entries[], pagination{limit,offset,total} }` |
| POST | `/topups` | Top-up. The `Idempotency-Key` header is required. Body: `{ amount, method: "card"\|"agent_cash", cardToken?, customerUserId? }` |

Errors are always: `{ "error": { "code", "message", "details?" } }` — 400 input, 401 token, 403 permission, 404 not found, 409 conflict, 413 size, 422 card declined.
`POST /topups`: 201 if executed, 200 + `duplicate:true` if the same key is sent again (with no second charge to the card). A declined card = 422 `TOPUP_DECLINED` + the reason, and the balance stays unchanged.
Simulated card tokens: `tok_declined` / `tok_insufficient` / `tok_expired` are declined, any other value is approved.

## Integrating into the repo (not done yet — these are the steps)

1. Copy `src/wallet/` and `src/wallet-api/` into `src/`, `tests/` into the repo root, and `db/wallet-schema.sql` into `db/`.
2. `package.json`: change `"test": "node --test src/index.test.js"` to `"test": "node --test"` (so it picks up the new tests, and it works on Node 20 in CI), and add `npm install pg`, then **commit `package-lock.json`** (CI uses `npm ci`).
3. `docker-compose.yml` (`db` service): add  
   `volumes: - ./db/wallet-schema.sql:/docker-entrypoint-initdb.d/10-wallet.sql`  
   (it runs when the volume is created from scratch; if an old `pgdata` exists, run `docker compose down -v` once).
4. In `src/index.js` (illustrative example, not tested here):
   ```js
   const { Pool } = require('pg');
   const { WalletService, PgStore, ensureSystemAccounts } = require('./wallet');
   const { createWalletRouter, StaticTokenAuthenticator, SimulatedCardGateway } = require('./wallet-api');

   const pool = new Pool({ host: process.env.DB_HOST, user: process.env.DB_USER,
     password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
   const accounts = await ensureSystemAccounts(pool); // inside an async function at startup
   const walletService = new WalletService({ store: new PgStore({ pool }), ...accounts });
   app.use('/wallet', createWalletRouter({ walletService, authenticator, cardGateway: new SimulatedCardGateway() }));
   ```
   `authenticator` = any object with `async verify(token) -> { userId, role } | null` (`StaticTokenAuthenticator` is provided for experiments).
5. Note: the current `src/index.test.js` does `require('./index')`; if the require starts opening a Pool, move the connection opening inside `if (require.main === module)` so the test doesn't hang.

## Assumptions the team must agree on

- **Registration (US-01)** must call `walletService.createWallet({ userId })` so that every user has a wallet. Nobody in the work split is formally responsible for users/login; the schema creates a `users` table with `IF NOT EXISTS` following the ER diagram.
- **Login**: a simple Bearer token (Q-22). The router is not tied to any particular scheme.
- **Transaction history** shows the raw ledger lines (a hold is two lines: a debit from AVAILABLE + a credit to HELD) with the `bucket`.
- **Fees and commission** are calculated by Sabir and sent to `capture`; Mohand only records them and verifies that commission ≤ fee ≤ held amount.
- The **Idempotency-Key** for top-ups is unique **per wallet**.
- `agent_cash` is for AGENT only, and it tops up the customer's wallet (`customerUserId`).
- `INSUFFICIENT_FUNDS` returns 422 (it is surfaced to the customer from the Payment API at Sabir's side, not from the Wallet API).
- There is no FK on `payment_id` / `refund_request_id` because the payments and refund_requests tables belong to Sabir; they will be added once those tables exist.
- The schema adds two columns on top of the ER diagram: `ledger_entries.seq` (insertion order) and `ledger_entries.reference` (top-up key).

## What was verified and what was not

| | Status |
|---|---|
| Service logic (hold/capture/release/topUp, duplicates, atomicity, concurrency) | Tested here on the Memory store (concurrency is simulated with a per-wallet lock) |
| The tests actually catch bugs | Tested: I deliberately broke the code 9 times and a test failed each time; and without the lock the balance goes negative (negative control) |
| The API | Tested over real HTTP (`node:http`) |
| **PgStore + `wallet-schema.sql` + triggers** | **Not run** (no Postgres here) — the PG test is ready, run it |
| **Mounting the router on real Express** | **Not tested** (no express here) — the test exists and runs automatically in the repo |
| **ESLint** | Not run (not available); I did a substitute check for the `semi` rule and unused variables, clean |
| Docker / GitHub Actions | Not tested |
