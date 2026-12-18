# WalletService Contract (handed over to Sabir)
 
All amounts are **decimal strings** (`"352.50"`, at most two decimal places, positive). Any value with more than two decimals, negative, or non-numeric → `INVALID_AMOUNT`. All identifiers are UUIDs.
 
```js
const svc = new WalletService({ store, payLinkWalletId, systemActorId });
```
 
| Function | Input | Result |
|---|---|---|
| `createWallet` | `{ userId, currency='EGP' }` | The wallet (idempotent per user) |
| `getWalletByUserId` | `userId` | A wallet or `null` |
| `getBalance` | `walletId` | `{ walletId, currency, available, held }` |
| `getHistory` | `walletId, { limit=50, offset=0 }` | `{ entries[], total, limit, offset }` newest first |
| `topUp` | `{ walletId, amount, reference, method, actorId }` | `{ duplicate, topUp, balance }` |
| `hold` | `{ walletId, paymentId, amount, actorId? }` | `{ status:'HELD', alreadyProcessed, amount, balance }` |
| `capture` | `{ walletId, paymentId, feeAmount='0.00', commissionAmount='0.00', agentWalletId?, actorId? }` | `{ status:'CAPTURED', alreadyProcessed, ... }` |
| `release` | `{ walletId, paymentId, reason?, actorId? }` | `{ status:'RELEASED', alreadyProcessed, ... }` |
 
## Important rules for Sabir
 
- `amount` in `hold` = the **total** (bill amount + fees), e.g. `352.50`.
- `capture`: the whole total is deducted from the held amount; `feeAmount` is recorded as income to the PayLink wallet; if `commissionAmount > 0`, `agentWalletId` is required and the commission is transferred from PayLink to the agent. Conditions: `commission ≤ fee ≤ held amount`, otherwise `INVALID_FEE`. Zero fees (promo) → no fee/commission entries.
- **Safe repeats**: the same `paymentId` in `hold`/`capture`/`release` a second time does nothing and returns `alreadyProcessed: true`. `hold` with the same paymentId and a different amount → `HOLD_CONFLICT`.
- `capture` after `release`, or the reverse → `INVALID_HOLD_STATE` (and when they race, only one succeeds).
- `capture`/`release` without a hold → `HOLD_NOT_FOUND`.
- The `Unknown` state: do not call `release`; leave the money held until evidence arrives.
- Every function runs in **a single transaction** (entries + audit), all or nothing.
 
## Error codes (`err.code`) and the matching HTTP status
 
| Code | HTTP |
|---|---|
| INVALID_ID / INVALID_AMOUNT / INVALID_REFERENCE / INVALID_FEE / INVALID_CURRENCY / INVALID_PAGINATION | 400 |
| WALLET_NOT_FOUND / USER_NOT_FOUND / HOLD_NOT_FOUND | 404 |
| INSUFFICIENT_FUNDS | 422 |
| HOLD_CONFLICT / INVALID_HOLD_STATE / DUPLICATE_REFERENCE_CONFLICT / DUPLICATE_OPERATION | 409 |
 
## A test wallet with a known balance (for the whole team)
 
```js
const { WalletService, MemoryStore } = require('./src/wallet');
const crypto = require('node:crypto');
const store = new MemoryStore();
const payLink = await store.createWallet({ id: crypto.randomUUID(), userId: crypto.randomUUID(), currency: 'EGP' });
const svc = new WalletService({ store, payLinkWalletId: payLink.id, systemActorId: crypto.randomUUID() });
const { id: walletId } = await svc.createWallet({ userId: crypto.randomUUID() });
await svc.topUp({ walletId, amount: '400.00', reference: 'seed-1' });   // a balance of 400.00 is ready
```
(`MemoryStore` mimics the same behavior as Postgres; for integrated tests use `PgStore`.)
 
