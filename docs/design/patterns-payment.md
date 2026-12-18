# Design Patterns - Payment Module

## 1. Strategy (service fees)
Code: `src/payment/fees.js`, configuration: `src/payment/rules.json`

**Problem:** each biller has its own fee rule, and rules change without changing the payment flow.
**Solution:** one class per rule with the same `calculate(amountCents)` method. `FeeCalculator` picks one per biller.

```mermaid
classDiagram
  FeeCalculator --> FixedFeeStrategy
  FeeCalculator --> PercentFeeStrategy
  FeeCalculator --> TieredFeeStrategy
  class FeeCalculator { +calculate(billerCode, amount, at, hasAgent) }
  class FixedFeeStrategy { +calculate(amountCents) }
  class PercentFeeStrategy { +calculate(amountCents) }
  class TieredFeeStrategy { +calculate(amountCents) }
```

**Result:** a biller using an existing rule type needs configuration only. A new rule type needs one class and one `case` in `buildStrategy`.
**Trade-off:** more classes than a single `if` chain.

## 2. State (payment life cycle)
Code: `src/payment/payment-state.js`

**Problem:** illegal moves (for example refunding an UNKNOWN payment) would lose money.
**Solution:** each state is a class that lists its allowed targets. `transitionTo` throws `INVALID_TRANSITION` otherwise.

```mermaid
stateDiagram-v2
  [*] --> INITIATED
  INITIATED --> FUNDS_HELD
  INITIATED --> REJECTED
  FUNDS_HELD --> SENT_TO_BILLER
  SENT_TO_BILLER --> COMPLETED
  SENT_TO_BILLER --> FAILED
  SENT_TO_BILLER --> UNKNOWN
  UNKNOWN --> COMPLETED
  UNKNOWN --> FAILED
  FAILED --> REFUNDED
```

**Result:** rules live in one place; the store also checks the expected state, so only one of two concurrent results wins.
**Trade-off:** states differ only in data, so a lookup table would also work; classes keep room for per-state behaviour.

## AI refactoring notes

### Strategy
**Before (first version of the fee logic):** one function with an `if/else` chain on the biller code, with fee numbers written inside the code.
**Prompt (Claude):** "Refactor the fee calculation so each rule type is its own class, all numbers come from configuration, and math uses integer cents only."
**AI answer:** `FixedFeeStrategy`, `PercentFeeStrategy`, `TieredFeeStrategy` and a `FeeCalculator` that builds them from config.
**Critique:** the answer was acceptable, but I checked three risks. (1) Rounding: the 1.5% fee needed an explicit half-up rule, added as a tested decision. (2) The tier boundary: 200.00 pays 2.00 and 200.01 pays 4.00, fixed by a test. (3) The commission must never exceed the fee because the wallet rejects it, so `FeeCalculator` caps it. Unneeded: a generic rule engine was not added.
**Final code:** `src/payment/fees.js`, `tests/payment/fees.test.js`.

### State
**Before:** a `state` string with `if` checks scattered in the service.
**Prompt (Claude):** "Model the payment life cycle from the section 2.5 table as State classes. Only the listed transitions are allowed. Completed, Rejected and Refunded are final. Unknown never goes to Refunded."
**AI answer:** one class per state with an allowed list and a shared `transitionTo`.
**Critique:** the state classes only check the rule. They do not make a concurrent change safe, so two results arriving together could both pass. I added compare-and-set in the store (`transition(id, expected, new)`) and a test where exactly one wins. Also the first service version captured the hold before changing state, which could race with a conflicting FAILED result, so the state change now goes first.
**Final code:** `src/payment/payment-state.js`, `src/payment/stores/memory-store.js`, `src/payment/payment-service.js`.

## Pattern to folder map

| Pattern | Folders and files | Why it is used |
|---|---|---|
| Strategy | `src/payment/fees.js`, `src/payment/rules.json` | Fee rule varies by biller |
| State | `src/payment/payment-state.js` | Only allowed life-cycle moves |
## 3. Known limitations
- **Pending biller callbacks without re-query:** `TopUpNet` payments that stay `PENDING` without a callback remain in `SENT_TO_BILLER` because no scheduled or active re-query job polls the biller yet.
- **Concurrent daily-limit race condition:** Two concurrent payment requests for the same customer can pass the daily-limit check before either commits its spend.
- **Unverified live PostgreSQL execution:** `pg-store.js` and `db/payment-schema.sql` have not been executed against a live PostgreSQL instance yet.
- **Biller fee configuration mapping:** `rules.json` maps `electroco` and `aquaco` to a fixed `2.50` fee, `topupnet` to `1.5%` (150 bps) with a `1.00` minimum, and `netco` to tiered `2.00` up to `200.00` and `4.00` above; any further biller/internet adapter updates must stay aligned with `rules.json`.
- **State transition order relative to wallet capture:** Payment state transitions to `COMPLETED` before `wallet.capture` finishes, while a duplicate/replayed biller outcome completes the capture.
- **Completed-payment refund (`FR-27`) not implemented:** Refunding a `COMPLETED` payment is not implemented yet and requires a `reverse` operation from the wallet (`Mohanad`).