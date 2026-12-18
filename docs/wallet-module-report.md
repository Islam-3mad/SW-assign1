# Wallet Module (Wallet, Ledger, API & Integration Tests)

## Mohannad Mohamed Mostafa — Wallet & Ledger

The Wallet module manages EGP balances through `src/wallet/wallet-service.js` and its MemoryStore and PgStore implementations. All monetary calculations use integer cents; available and held balances are derived from ledger entries rather than maintained as an independently editable balance. Top-ups, holds, captures, releases, fees and agent commissions are recorded as auditable ledger movements. The PostgreSQL schema (`db/wallet-schema.sql`) defines users, wallets, ledger entries and audit records, with database constraints and append-only triggers. Wallet operations are designed to use atomic transactions and per-wallet locking, with idempotency to prevent duplicate operations and insufficient-funds checks to prevent overspending. The service contract with Payment is documented in [wallet/CONTRACT.md](wallet/CONTRACT.md).

## Mohamed Sheriff Ahmed — Wallet API & Integration Tests

The Wallet API (`src/wallet-api/`) exposes `GET /wallet/balance`, `GET /wallet/transactions` (paginated) and `POST /wallet/topups`. It resolves the wallet from the authenticated bearer token, validates top-up inputs, requires an Idempotency-Key, supports a simulated card gateway and agent-cash top-ups, and returns consistent HTTP error responses. Router and handler logic are separated from the wallet service and persistence layer. Integration tests exercise the API over HTTP, including authorization, balance/history, invalid requests, declined cards and repeat top-ups. The Phase 2 integration review additionally covered customer registration, wallet creation, catalog/contact integration, and Docker/Postman troubleshooting; this is documented in [phase2-review.md](phase2-review.md) and [prompt-log.md](prompt-log.md).

## Verification and known limitations

- The standalone Wallet/API test run documented in [wallet/README.md](wallet/README.md) reported **82 tests: 80 passed, 0 failed, 2 skipped**. The skipped PostgreSQL and Express tests were not verified in that run. The shared service contract includes a concurrency test and append-only ledger checks; these must also be verified on the real PostgreSQL environment. See [wallet/TEST-MAP.md](wallet/TEST-MAP.md) for requirement-to-test traceability.
- A later local check reported successful customer registration, token-authenticated top-up and a balance of EGP 1000.00 available / EGP 0.00 held. Biller inquiry worked after fixing the mock server's container network binding. These checks do not establish full-suite coverage or successful deployment.
- The card gateway and simple bearer authentication are classroom-demo mechanisms, not production payment processing/authentication. Reversal of an already completed payment (FR-27) is not the same as releasing held funds after a confirmed biller refusal, and is not claimed as implemented by this wallet module.
- Test results are specific to their reported runs; do not sum them with the figures in [payment-module-report.md](payment-module-report.md). Full CI coverage and deployment should be evidenced by actual GitHub Actions results.
