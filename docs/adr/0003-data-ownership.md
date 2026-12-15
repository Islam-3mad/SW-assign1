# ADR-0003: Who owns which data

| Option | For | Against |
|---|---|---|
| A. Shared tables, any module writes | fast to build | no clear owner; breaks the "adding a biller touches one module" target |
| B. One schema, each module owns its tables, others use its interface (chosen) | one DB to run, clear owners | needs discipline (no cross-module writes) |
| C. Database per service | strong isolation | wrong size for this project |

**Decision:** B. Wallet module: `users, wallets, ledger_entries, audit_log`. Payment module: payments and refunds.
Biller Integration: `biller_callbacks`. Notifications: `notification_deliveries`.
Reconciliation writes CSV reports and never writes payment or wallet tables: it asks the payment service to apply a result (`applyBillerResult`), and only for payments in `Unknown`.
**Consequences:** the biller side cannot move money, and the payment side never parses a biller protocol.
