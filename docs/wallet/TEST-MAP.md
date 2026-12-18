# Mapping tests to User Stories

Files: `C` = `tests/wallet/contract.js` (runs on Memory and on Postgres), `A` = `tests/wallet-api/wallet-api.test.js`, `M` = `tests/wallet/money.test.js`, `S` = `wallet-service.memory.test.js` / `wallet-service.pg.test.js`.

| User Story / NFR | Tests |
|---|---|
| **US-01** An empty EGP wallet for every user | C: wallets › creates one empty EGP wallet… ; A: GET /balance › zero balances |
| **US-04** Available/held balance + history newest first + own data only | A: GET /balance (held shows in held), own wallet only, all of GET /transactions; C: history newest first, paginated |
| **US-05** Top-up by card / agent cash / card failure | A: POST /topups by card (success, declined, idempotent, 10 concurrent), by agent cash; C: top-up |
| **US-06** Every movement is an entry, balance = sum of entries, append-only | C: ledger integrity › balance equals the sum…; S(pg): append-only triggers; A: sumByBucket matches the balance |
| **US-14 / US-29** Zero fees, 40% commission (1.00 out of 2.50), no commission without fees | C: capture › agent 40% commission, fee is 0 (promotion) ; A: the agent sees the commission |
| **US-15** Hold then capture, reject insufficient balance | C: hold › moves the total…, rejects insufficient funds, capture › turns the hold…; A: hold then capture |
| **US-16** A repeated request does not charge twice | C: hold is idempotent, capture is idempotent, the same payment held 10 times, 10 simultaneous captures |
| **US-18 / Hard case 4 / NFR-02** Two 352.50 requests against 400 | C: two simultaneous… (30 rounds), 20 simultaneous holds…; S: negative control (without the lock the balance goes negative); A: concurrent holds |
| **US-27** Release the hold when payment fails + prevent repeats (D09) | C: release › returns…, releases only once, 10 simultaneous release triggers, capture and release racing |
| **US-33 / NFR-05** An audit record for every movement | C: every ledger entry has exactly one audit record; S(pg): append-only audit_log |
| **NFR-07** Exact decimal numbers | All of M; C: exact decimal arithmetic (0.10 + 0.20) |
| Transaction safety (atomicity) | C: atomicity › failure half-way through a hold / while recording the fee |
| API security | A: authentication, validation, routing, 403 for agent_cash, card top-up can't target another user |
| Wallet API integration with Mohand's service and the Ledger | A: integration with the wallet service and ledger (4 scenarios + concurrency) |
