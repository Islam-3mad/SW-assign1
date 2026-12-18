# PayLink — Phase 2 Final Report
Implementation, Testing, Architecture Evolution and Local Deployment

**Submission date:** 18 December 2026  
**Repository:** [Islam-3mad/SW-assign1](https://github.com/Islam-3mad/SW-assign1)  
**Verified baseline:** main commit 936c914, CI Pipeline #61, 18 December 2026  
**Status:** Consolidated team report; test and deployment results below are from the actual CI run, with limitations stated separately.

## 1. Executive summary and contributions

PayLink implements a classroom backend for utility payments from a digital wallet, using Node.js 22, Express, PostgreSQL, Redis and Docker Compose. Three mock billers simulate synchronous JSON, XML refusal and asynchronous callbacks. Payment orchestration reserves funds before contacting a biller. Confirmed success captures funds; confirmed failure releases the hold and records a refund; ambiguous responses retain held funds. Idempotency, ledger auditing and state rules protect against repeated requests and uncertain outcomes.

| Verified CI metric (run #61) | Result |
|---|---|
| Automated tests | 263 passed / 263; 28 suites; 0 failed, 0 skipped |
| Source line coverage | 90.64% (70% threshold) |
| Branch / function coverage | 90.32% / 88.47% |
| Build and deployment | Both jobs successful; total 1m 13s |

| Member | Main contribution across Phase 2 |
|---|---|
| Mohannad Mohamed Mostafa (mohanedmohamed864) | Wallet domain and ledger; exact money, holds/capture/release, atomicity and storage. Requirements traceability. |
| Mohamed Sheriff Ahmed (Mohamedsherif-S) | Wallet API, authentication boundary and integration testing; whole-system integration, mock connectivity fix, Postman demo and report consolidation. |
| Mohamed Saber (Saber0503) | Payment Processing, Fees and Commissions, state machine, limits, payment persistence and domain tests. |
| Islam (Islam-3mad) | Biller adapters/mock integration, callbacks, notifications, reconciliation, background worker, Redis and Docker/CI/CD deployment. |

Supporting reports: [wallet-module-report.md](wallet-module-report.md), [payment-module-report.md](payment-module-report.md), [integration README](integration/README.md), [phase2-review.md](phase2-review.md).

## 2. Architecture and working modules

The application is a layered modular monolith for the financial transaction path, with a broker-backed worker for notifications and reconciliation. HTTP routes validate input and resolve authenticated identity; application services enforce rules; persistence and integrations implement infrastructure contracts. PostgreSQL is the authority for local financial records. An adapter hides each biller's protocol, and a worker handles retryable side effects asynchronously through Redis Streams.

| Component / source | Responsibility |
|---|---|
| Accounts, Wallet and Wallet API (src/accounts/, src/wallet/, src/wallet-api/) | Registration/token, customer wallet, exact ledger operations, holds, top-ups, balance and history. |
| Biller Catalog and app routes (src/, db/) | Catalog and required input, preliminary administration and support lookup; session/catalog persistence. |
| Payment Processing (src/payment/, src/payment-api/) | Inquiry, idempotent creation, limits, state transitions, orchestration and callback result application. |
| Fees and Commissions (src/payment/fees.js, rules.json) | Fixed, percentage, tiered and promotion rules; eligible agent credit on completion. |
| Biller Integration (src/billers/, mocks/) | Adapter/Factory, JSON/XML contracts, callback authentication, re-query and timeout handling. |
| Notifications / Reconciliation (src/notifications/, src/reconciliation/, src/worker.js) | SMS/push delivery and retry, background event handling, settlement difference detection. |

**Logical flow:** Postman/client → Express API → Payment service → Wallet / ledger (PostgreSQL) → Biller Factory and Adapter → Mock biller. The payment result updates domain state and financial records; events pass through Redis to the worker for notification and reconciliation work. TopUpNet callback returns to the API and applies a normalized result idempotently.

The Compose stack runs the app, worker, database, Redis and ElectroCo, AquaCo and TopUpNet mocks. SQL migrations are stored in db/; Phase 2 review reports ten tables including sessions and catalog. The three mock protocols are REST JSON (ElectroCo), SOAP-style XML (AquaCo), and accepted-then-callback JSON (TopUpNet). NetCo's batch integration is optional and is not claimed as delivered.

The brief calls for a 20-operation OpenAPI API; the current contract is preliminary. The documented minimum demo endpoints are POST /accounts/register, POST /wallet/topups, GET /wallet/balance, GET /wallet/transactions, POST /payments/inquiry, POST /payments, GET /payments/:id and GET /openapi.json. The account token is for classroom demonstration; production authentication and full administrative API coverage remain outside verified scope.

## 3. Financial rules and payment lifecycle

All internal money uses integer minor units (piasters) and the HTTP interface returns decimal strings. The wallet tracks available and held amounts from ledger movements, never directly overwriting the balance. Database transactions and wallet locks guard against overspending; idempotency protects top-ups and payments. A replay must return the original result rather than charge again.

| Business rule | Implemented design / example |
|---|---|
| Basic / verified daily limits | 5,000 / 30,000 EGP; single payment 5–10,000 EGP. |
| Electricity and water | Fixed 2.50 EGP fee. |
| Mobile top-up | 1.5% fee, minimum 1.00 EGP. |
| Internet | 2.00 EGP through 200 EGP, 4.00 above; fee rule only if NetCo enabled. |
| Promotion | Configurable time-bound zero-fee rule for selected biller. |
| Agent commission | 40% of fee on qualifying completed agent transaction. |
| Timeout and retry | Unknown retains hold; up to three re-queries per brief (1, 5, 15 minutes). |
| Notification retry | Initial attempt plus three retries, then undelivered. |

State transitions: Initiated → FundsHeld → SentToBiller → Completed / Failed / Unknown. Initiated → Rejected when validation fails; Unknown resolves to Completed or Failed upon definitive evidence; Failed → Refunded after release. The terminal states are Completed, Rejected and Refunded.

Example with 1,000.00 EGP available and a 350.00 EGP electricity bill: hold 352.50 (available 647.50, held 352.50); capture after success (available 647.50, held 0.00). If instead the biller definitively refuses, release 352.50 (available 1,000.00, held 0.00). These are expected demonstration balances, not invented live response screenshots. Refund of a completed payment is a separate optional requirement (FR-27), not the failed hold release implemented here.

## 4. Design pattern catalogue

The five primary patterns are Adapter, Factory, Strategy, State and Observer. The integration design also uses retry commands. The before examples below describe the design smells the patterns avoid; they are illustrative pseudocode rather than falsely attributed historical commits. See the module reports and prompt log for actual recorded prompts, responses and critiques.

| Pattern | Problem / before (illustrative) | Final code area and benefit |
|---|---|---|
| Adapter | Payment service directly parses JSON/XML and callback-specific fields. | src/billers/adapters/: uniform inquire/pay/queryStatus, normalized outcomes. |
| Factory | A central if/else must change on every new biller. | src/billers/factory.js: builds adapters from configuration and discovered integrations. |
| Strategy | A large conditional mixes fee types and biller names. | src/payment/fees.js and rules.json: interchangeable fixed, percentage, tiered, promotion calculations. |
| State | Callers assign arbitrary status strings, then repeat side effects. | src/payment/payment-state.js and payment-service.js: explicit permitted transitions and idempotent application of results. |
| Observer | Payment synchronously sends messages and fails if provider is down. | src/notifications/, src/worker.js: listeners react to events; notification retries do not invalidate payment. |

### AI-assisted pattern review

| Review prompt | Answer and critique / final decision |
|---|---|
| Compare a uniform biller adapter against embedding protocol-specific calls in payment orchestration. | Adapter contract isolates changes; reject exposing wire amounts/errors to payment. Use normalized status and integer piasters. |
| Check adding a new biller without modifying existing modules. | A centralized switch would violate hard case 8; discover a new adapter and configuration instead. |
| Check fee assignment against brief §2.6. | Correct mismapped fee types: AquaCo fixed and TopUpNet percentage; avoid floating-point rounding. |
| Review state transition and refund guard for repeated or conflicting results. | Reject unconditional refund on timeout; maintain hold for Unknown and transition once on valid evidence. |
| Review notification provider outage behavior. | Reject synchronous provider dependency; use event consumption and retry with terminal undelivered state. |

These are review tasks and conclusions represented in the consolidated prompt log, not invented historical AI transcripts. The final code is in the repository; detailed payment and integration notes provide the technical examples and paths.

## 5. Test results and hard cases

**Observed CI evidence:** [Pipeline run #61](https://github.com/Islam-3mad/SW-assign1/actions/runs/50358446628) on main commit 936c914 was successful on 18 December 2026. The [build-lint-test job](https://github.com/Islam-3mad/SW-assign1/actions/runs/50358446628/job/155353864439) succeeded in 39 seconds. Node test runner recorded 263 total, 28 suites, 263 pass, zero fail, cancelled, skipped or todo. Coverage output for all included src/** files: 90.64% lines, 90.32% branches, 88.47% functions. The 70% line gate passed; tests took approximately 3.43 seconds in the reported CI run.

The earlier module reports recorded 82 wallet-focused tests (80 pass; 2 environment skips) and a 226-test suite (225 pass, 1 skip). Those historical counts overlap the final suite and must not be added to it. The current CI run supersedes them.

| # | Required hard case | Automated evidence in CI #61 |
|---|---|---|
| 1 | Duplicate request | Service and HTTP same-key tests: single charge, duplicate returns first result. |
| 2 | Slow ElectroCo / timeout | UNKNOWN and later status found; payment-layer test retains hold and processing notification. |
| 3 | AquaCo refuses | Adapter refusal reports clear reason; payment service FAILED → REFUNDED and releases hold. |
| 4 | Concurrent payments | Two simultaneous payments with funds for one: one Completed, one Rejected, never negative. |
| 5 | SMS provider unavailable | Payment completes; 3 retries after initial attempt; final undelivered status. |
| 6 | Duplicate TopUpNet callback | Mock end-to-end and payment-layer tests: completion once, second ignored. |
| 7 | Settlement lists Failed payment | Difference flagged for support; state remains unchanged. |
| 8 | New biller | Test verifies one adapter file plus configuration, no existing module change. |

The test log explicitly lists all eight hard cases. Unit/domain, HTTP API, adapter integration and PostgreSQL wallet-store tests provide different evidence; simulated services do not equal a full production environment. The run also reports high wallet service coverage (99.48% lines) and PostgreSQL store coverage (91.15% lines); worker coverage is lower (59.38%), a useful improvement area.

### TDD evidence and reproduction

The main commit history explicitly records separate failing-test-first (red) and implementation (green) commits. The following commit links were checked in repository history; the final CI verifies the resulting suite. Historical execution results for individual red commits were not independently replayed.

| Feature | Red: tests first | Green: implementation |
|---|---|---|
| FeeCalculator / Strategy | [9e3c9f7](https://github.com/Islam-3mad/SW-assign1/commit/9e3c9f7) | [f3d6844](https://github.com/Islam-3mad/SW-assign1/commit/f3d6844) |
| LimitsChecker | [b7a8758](https://github.com/Islam-3mad/SW-assign1/commit/b7a8758) | [4d53284](https://github.com/Islam-3mad/SW-assign1/commit/4d53284) |
| State machine | [aa78a19](https://github.com/Islam-3mad/SW-assign1/commit/aa78a19) | [139ffd7](https://github.com/Islam-3mad/SW-assign1/commit/139ffd7) |
| Payment success and idempotency | [26a8510](https://github.com/Islam-3mad/SW-assign1/commit/26a8510) | [0c9ae8d](https://github.com/Islam-3mad/SW-assign1/commit/0c9ae8d) |
| Refusal and refund | [44c397b](https://github.com/Islam-3mad/SW-assign1/commit/44c397b) | [02615e1](https://github.com/Islam-3mad/SW-assign1/commit/02615e1) |
| Unknown / callback | [37c6477](https://github.com/Islam-3mad/SW-assign1/commit/37c6477) | [f2615df](https://github.com/Islam-3mad/SW-assign1/commit/f2615df) |
| Agent commission | [8aa2322](https://github.com/Islam-3mad/SW-assign1/commit/8aa2322) | [792fbb2](https://github.com/Islam-3mad/SW-assign1/commit/792fbb2) |

Subsequent refinement evidence includes [aadc928](https://github.com/Islam-3mad/SW-assign1/commit/aadc928) (fee-to-biller mapping correction), [24edf4b](https://github.com/Islam-3mad/SW-assign1/commit/24edf4b) (payment service/store/port integration) and [6a8b4c5](https://github.com/Islam-3mad/SW-assign1/commit/6a8b4c5) (Strategy/State notes). These are confirmed subsequent changes, not all explicitly labelled cleanup; three distinct pure refactor commits are not verified.

Reproduce: npm ci, npm run lint, npm run test:coverage. The CI command uses Node's test runner, includes src/** and fails below 70% line coverage. PostgreSQL tests use DATABASE_URL as described in README.

## 6. Architecture decisions and quality analysis

The three ADRs under [docs/adr](adr/) document architecture style, module communication and data ownership. Supporting analysis is in [quality-analysis.md](quality-analysis.md).

| Decision | Alternatives considered | Trade-off and chosen approach |
|---|---|---|
| Architecture style | Modular monolith vs full microservices | Single local stack simplifies transactions and development; module boundaries allow later splitting. |
| Communication | Direct synchronous calls vs queued events | Direct financial domain calls preserve immediate validation; Redis events isolate retryable side effects and slow providers. |
| Data ownership | Shared writable data vs domain-owned interfaces | PostgreSQL supports transactions; wallet/payment services own relevant operations to avoid bypassing ledger invariants. |

**Performance.** Direct intra-process calls reduce network overhead on the money path, and asynchronous delivery avoids waiting on providers. Lock contention and database writes constrain scaling under concurrent transactions. Target: 100 payments/s for 60 seconds; no verified load benchmark was captured, so the target is not represented as achieved.

**Availability.** Three isolated mock billers, timeout handling, a separate worker and retained holds limit outage effects. Retryable notifications can fail without invalidating completed payments. Single-host Docker and a single database remain failure domains. Production would require redundancy, backup recovery, durable event processing and monitored retry queues.

**Modifiability.** Adapter and Factory isolate external protocol change; Strategy isolates fee rules; domain ports separate accounting from infrastructure. The new-biller test and ElectroCo v2 change demonstrate the intent. Limits, authorization, and administrative features should be extended through domain boundaries rather than bypassing them.

The evolution from Phase 1 monolith retains the financial transaction path while moving Notifications and Reconciliation-related event handling to a Redis Streams worker. Current broker is Redis, not RabbitMQ; report what Compose actually runs. A production reconciliation ingestion schedule and durable atomic outbox need further verification or work.

## 7. ElectroCo API v2 change request

ElectroCo API v2 renames fields, expresses money in piasters rather than EGP and uses HMAC-SHA256 signing of timestamp.body with X-Timestamp and X-Signature headers. The integration retains the same normalized contract for the callers. See [change-request-electroco-v2.md](change-request-electroco-v2.md).

| Changed file / configuration | Purpose |
|---|---|
| src/billers/adapters/electroco.js | Add ElectroCoV2Adapter and build() version choice. |
| docker-compose.yml / environment configuration | BILLER_ELECTROCO_API_VERSION=2 and BILLER_ELECTROCO_SECRET (no real secret disclosed). |
| mocks/electroco-mock.js | Serve /api/v2/* and check signatures. |
| tests/biller-integration/electroco.test.js | Validate v2 request/response handling and compatibility. |

The change-request note identifies unchanged external contracts: src/billers/contract.js, factory.js, callbacks.js, requery.js, wallet/, wallet-api/, payment, notifications/, reconciliation/ and worker.js. The v2 change itself is scoped to the integration, configuration, mock and tests. This is different from comparing every Phase 1-to-final source change, which naturally includes new feature modules. CI confirms the overall suite passes; the scoped change-request diff and tag comparison still need to be archived as submission evidence.

## 8. Pipeline and local deployment

The repository's workflow is .github/workflows/ci.yml. Pushes and PRs run dependency installation, lint, tests with coverage, Compose validation and Docker build. A successful main push triggers deploy-local on the self-hosted runner via scripts/deploy.sh (full Compose deployment with health check and rollback step).

| Execution evidence | Observed result |
|---|---|
| CI Pipeline #61 (main 936c914) | Success, total 1m 13s |
| build-lint-test | Success, 39s (tests and coverage gate passed) |
| deploy-local | Success, 26s; full-stack deployment step completed |
| Build / deploy warnings | Node 20 action-runtime deprecation warnings for checkout/setup-node; not test failures |

[Deployment job logs](https://github.com/Islam-3mad/SW-assign1/actions/runs/50358446628/job/155354320497) show scripts/deploy.sh and Docker build. Earlier main run #46 failed during integration/deployment, followed by the successful main run #51 after PR #19. The mock server fix binds standalone mocks to 0.0.0.0 in Docker so other containers can reach them rather than their own loopback. A green deployment job verifies the configured script completed; a forced rollback drill was not independently performed.

**Run locally (two commands after clone):** docker compose up -d --build, then curl http://localhost:3000/. Fresh database volumes apply migrations; existing volumes may require the documented 40-accounts.sql migration. To rollback, deploy the last known-good revision/image and rerun the health check; do not delete PostgreSQL data volumes. The runner must be online with Docker available, but a teammate can demonstrate local Postman tests on their own machine and inspect the team's shared Actions run.

### Deployment comparison (relative estimates, no vendor quote)

| Option | Cost | Scaling | Risk |
|---|---|---|---|
| Local Compose / self-hosted runner | Existing computer; electricity and maintenance | Limited to laptop CPU/RAM; manual scale | Runner offline, port conflicts, single machine, no SLA |
| Cloud virtual machine | Recurring VM, disk, network and backups | Resize VM or add VMs/load balancer | Team manages OS patches, DB, secrets and recovery |
| Managed container service | Usage charges plus managed DB/Redis, network and monitoring | Horizontal scaling and managed orchestration | Vendor dependency, configuration complexity and usage cost |

For year work, local Compose is the simplest reproducible option. For real financial workloads, consider managed containers and durable managed storage after correctness, security, scalability and operational controls are established. See [deployment-comparison.md](deployment-comparison.md).

## 9. AI lessons, demo and known limitations

The consolidated [prompt log](prompt-log.md) contains 55 entries at the reviewed baseline: 16 original Phase 1 entries and 39 later entries (including actual final-review tasks). At least five documented correction themes include state/refund guards, fee assignment, exact money, repeated callbacks, notification failure isolation and mock binding. AI accelerated analysis, diagrams, test writing and troubleshooting; it sometimes supplied assumptions inconsistent with the brief. The team compared proposed answers to business rules, code, tests and actual CI logs. Final-review entries are not historical evidence of prompts that cannot be recovered.

**Video plan (8 minutes).** 0:00–3:00: register a demo customer, top up 1,000 EGP, inquire, pay and inspect Completed plus balance/history. 3:00–5:30: configure mock refusal, use a fresh idempotency key, show failed/refunded outcome and restored balance; return mock to normal. 5:30–8:00: open Actions, show green build/test/coverage and deploy-local logs and health. The CI deployment is verified; the team should record and submit the actual video, not substitute this script.

### Final remaining items and limitations

| Item | Current evidence / next step |
|---|---|
| API and business scope | Preliminary OpenAPI; complete/verify ≥20 business endpoints, admin fee/limit changes, verification upgrade, account block/velocity, full support and audit coverage. |
| Financial robustness | Tests cover core invariants; harden daily-limit concurrency, atomic payment-state/capture/event crash consistency and fully verify asynchronous pending recovery paths. |
| Quality targets | Coverage passed; record the 100 payments/s × 60s benchmark and quantify full audit coverage and cross-biller availability separately. |
| TDD and pattern history | Seven actual red/green commit pairs linked above; separate cleanup commits for three features and original before/after refactoring evidence still need confirmation. |
| Operations | Verify scheduled settlement ingestion and production-grade auth; rollback is configured, not independently drill-tested. |
| Submission | No tags were visible during review. Create final tag after team approval and CI; phase-1 tag must identify historical snapshot. Submit both phase PDFs and the 8-minute demo to the course page. |

**Conclusion.** The repository provides a working classroom stack, a successful automated pipeline, eight tested hard cases and a clear module-level design. The verified coverage substantially exceeds the threshold. The remaining scope is explicitly listed rather than represented as completed without evidence.
