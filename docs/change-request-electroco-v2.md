# Change request: ElectroCo API v2

v2 renames fields, sends amounts in piasters instead of pounds, and signs every request (HMAC-SHA256 over `timestamp.body`, headers `X-Timestamp`, `X-Signature`).

**Files that changed for the change itself:**
- `src/billers/adapters/electroco.js`: added `ElectroCoV2Adapter`; `build()` picks v1 or v2 from `BILLER_ELECTROCO_API_VERSION`.
- Configuration: `BILLER_ELECTROCO_API_VERSION=2`, `BILLER_ELECTROCO_SECRET=...` (env / compose).
- Test support: `mocks/electroco-mock.js` serves `/api/v2/*` with signature checking; `tests/biller-integration/electroco.test.js` covers v2.

**Files that did not change:** `src/billers/contract.js`, `factory.js`, `callbacks.js`, `requery.js`, `src/reconciliation/`, `src/notifications/`, `src/worker.js`, `src/wallet/`, `src/wallet-api/`, and the payment module.
Callers still use `inquire`/`pay`/`queryStatus` with integer cents; v2's piasters are the same unit, so no conversion leaks out.
Verify with `git diff phase-1..final --stat -- src/` for the exact list.
