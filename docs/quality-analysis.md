# Performance, availability and modifiability (Biller Integration)

**Performance.** Payments to live billers are I/O bound: each call waits on the biller (ElectroCo < 1 s, AquaCo 2-4 s). Node's non-blocking `fetch` lets one process hold many such calls; the 10 s timeout caps each one.
Slow work (SMS retries, re-query, reconciliation) runs in the worker, off the request path. The target of 100 payments/s for 1 minute has **not been measured yet**: it needs a load test against the mocks with the real payment module.
**Availability.** One adapter per biller, built lazily by the factory, so an ElectroCo outage returns `UNKNOWN` for ElectroCo payments only; other billers keep working. A timeout never refunds: money stays held until a callback, a re-query or reconciliation proves what happened.
Re-query state is rebuilt from `listUnknown()` after a worker restart; callbacks and deliveries are deduplicated in PostgreSQL, so several instances are safe. Redis is a single point of failure for the worker's events (accepted for a local deployment).
**Modifiability.** A new biller is one file in `src/billers/adapters/` plus `BILLER_<NAME>_*` config (hard case 8, tested). The ElectroCo v2 change touched one adapter file (see `change-request-electroco-v2.md`).
