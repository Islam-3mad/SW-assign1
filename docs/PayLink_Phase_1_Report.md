# PayLink — Phase 1 Report
Requirements, Software Design and DevOps Foundation

**Phase 1 deadline:** 25 November 2026  
**Consolidated review:** 18 December 2026  
**Repository:** Islam-3mad/SW-assign1  
**Scope:** Team report consolidating the original Phase 1 submission and design review. This revision does not claim that later implementation or verification existed on the original submission date.

## 1. Project overview and team contributions

PayLink is a bill-payment and digital-wallet backend for Egypt. Customers and shop agents can use a wallet to pay utilities, while the platform collects service fees and pays eligible agents a commission. The engineering challenge is to protect customers' money when a biller refuses, times out, repeats a callback or responds inconsistently.

| Member | Phase 1 contribution |
|---|---|
| Mohannad Mohamed Mostafa (mohanedmohamed864) | Requirements engineering: stakeholder analysis, user stories, acceptance criteria, priorities and business-rule clarification. |
| Mohamed Saber (Saber0503) | Software design: domain, use-case, payment and refund sequences, state and ER diagrams; design consistency. |
| Islam (Islam-3mad) | DevOps foundation: repository setup, Node/Express application, Docker and PostgreSQL Compose, CI workflow. |
| Mohamed Sheriff Ahmed (Mohamedsherif-S) | Integration and quality review: cross-check requirements, diagrams, money and payment state rules, PR integration and pipeline evidence. |

**Technology decision.** Node.js with Express, PostgreSQL and Docker Compose; GitHub Actions for automated lint, test and build. A modular monolith separates HTTP controllers, domain/application services and infrastructure so that modules can evolve without requiring multiple deployments at the outset.

## 2. Requirements pack and scope

The original requirements review recorded 35 user stories with Given/When/Then acceptance criteria, 10 measurable non-functional requirements and 32 questions, ambiguities and decisions. Priority totals: 26 Must, 7 Should, 2 Could. Traceability covers FR-1–FR-28 and the eight hard cases described in the brief. See [requirements.md](requirements.md) and [requirements.pdf](requirements.pdf) for the full pack, not just this summary.

| Stakeholder | Main needs |
|---|---|
| Customers | Register, view wallet/history, top up, inquire, pay, receive status and avoid double charge. |
| Agents | Pay for customers and receive commission once on successful payment. |
| Billers | Correct references, protocol-specific payment exchange and settlement. |
| Support and administration | Search complete payment history, manage accounts/catalog and review reconciliation differences. |
| PayLink / auditors | Accurate fees, immutable ledger and audit trail, controlled limits and reliable deployment. |

The six minimum modules are Accounts and Wallet, Biller Catalog, Payment Processing, Biller Integration, Fees and Commissions, and Notifications. Fraud checks and Reconciliation are additional responsibilities. NetCo batch integration is optional; the required live mocks are ElectroCo, AquaCo and TopUpNet.

### Measurable quality requirements (design targets)

| Quality | Target / measurement plan |
|---|---|
| Correctness | Zero double charges or negative balances in duplicate and concurrent tests. |
| Performance | Sustain 100 payments/s for 60 seconds against mock billers. |
| Resilience | A failed biller does not prevent independent biller payments. |
| Modifiability | Add one adapter and configuration without changing existing modules. |
| Auditability | 100% of money movements record actor, time and reason. |
| Testability | At least 70% domain line coverage in CI. |

These are Phase 1 targets, not measurements from the skeleton. The final report records Phase 2 results.

## 3. Design pack and money model

The six editable PlantUML sources in [docs/design](design/) cover use cases, domain class model, payment sequence, failed-payment refund sequence, payment state and database ER model. The original quality review records review of six rendered previews. Source files remain the authoritative design artifacts.

| Diagram | Function |
|---|---|
| Use-case | Actors and required customer, agent, support and administrative behavior. |
| Domain class | Separates wallet, ledger, payment, biller, fee and notification responsibilities. |
| Pay a bill sequence | Inquiry, fee, limits, hold, biller call, result, capture or release and receipt. |
| Refund failed payment sequence | Definitive failure, one release, transition to Refunded and audit. |
| Payment state | Allowed transitions and terminal states; no automatic refund of uncertainty. |
| ER model | Relational persistence and relationships for wallets, payments, ledger and supporting data. |

### Payment lifecycle contract (brief §2.5)

- Initiated → FundsHeld when checks pass; Initiated → Rejected when checks fail.
- FundsHeld → SentToBiller when dispatched.
- SentToBiller → Completed, Failed or Unknown based on the result.
- Unknown → Completed or Failed only after definitive confirmation or failure evidence.
- Failed → Refunded after the hold is released once.
- Completed, Rejected and Refunded are terminal. An Unknown payment remains held.

The Phase 1 consistency review identified three key safeguards: D05 credits the full fee and pays the agent's 40% commission only on successful eligible payments (2.50 EGP fee, 1.00 EGP agent, 1.50 EGP net); D08 prevents releasing an Unknown hold without evidence; D09 allows an existing Failed state to release its hold and record the transition and audit under a lock, without a second release on replay. These are design decisions; Phase 2 tests validate their implemented behavior.

### Data and interfaces

A wallet's balance is derived from append-only ledger movements; available and held buckets are separate. Monetary values use exact decimal/piaster arithmetic rather than floating point. Each payment has a unique reference and idempotency key; biller adapters normalize protocol results. The application owns payment state and wallet accounting, not the external biller. The design prioritizes atomic wallet checks, immutable audit history and separation of fees from payment principal.

## 4. DevOps foundation and evidence

The Phase 1 Dockerfile used Node.js 20 and npm ci. Compose configured the application and PostgreSQL with a database health check. A clean-clone Compose start and an application response on localhost:3000 were reported by the DevOps member; independent database query logs were not captured at the time.

GitHub Actions CI Pipeline #20 passed on main at commit a06eaf9 after PR #10. The build-lint-test job took 27 seconds and included lint, tests and Docker build. One warning was recorded. Main was protected through PR workflow. Phase 1 did not yet require production-like authentication or live biller execution.

**Reproduce foundation:** check out the original Phase 1 commit (a06eaf9), run docker compose up --build, then inspect the application and PostgreSQL health. Review [repository Actions](https://github.com/Islam-3mad/SW-assign1/actions). Do not substitute final-branch results for original Phase 1 CI evidence.

## 5. AI-assisted work and lessons

The original Phase 1 prompt log contained 16 entries: 5 requirements entries from Mohannad, 7 design entries from Mohamed Saber and 4 DevOps entries from Islam. Four documented refinements concerned incorrect priority counts, a false contradiction claim, refund guards and incomplete PlantUML. Mohamed Sheriff integrated the design/quality review and PR evidence. The consolidated [prompt log](prompt-log.md) retains historical entries and distinguishes later Phase 2 review.

The strongest prompts stated the role, brief context, exact rules, expected output and acceptance criteria. AI accelerated the creation of user stories and diagram sources, but the team needed to validate counts, state transitions, money ownership and the behavior of Docker/CI. A generated diagram or test was not accepted as proof of working software.

## 6. Phase 1 submission checklist

| Required artifact | Evidence / status |
|---|---|
| Requirements Markdown and PDF (≥25 stories, ≥6 NFRs, priorities, questions/decisions) | Original review: 35 stories, 10 NFRs, 32 questions/decisions; files under docs/. |
| Six editable design sources | docs/design/; original review reports six previews. |
| Docker and Compose skeleton | Dockerfile, docker-compose.yml; team-reported startup. |
| CI and PR rules | CI Pipeline #20 passed, commit a06eaf9, after PR #10. |
| Prompt log ≥5 entries and ≥2 corrections | Original 16 entries and four documented refinements. |
| Phase 1 report | Consolidated team report, Markdown and PDF. |

**Remaining historical evidence:** an independent database connection check on the Phase 1 skeleton and a green run specifically on a phase-1 tag were not verified. The repository showed no tags during the 18 December review; a phase-1 tag must identify the actual historical Phase 1 snapshot, not the final branch. Upload the required PDF to the course portal separately.

