# ADR-0001: Architecture style

**Status:** accepted. **Context:** one team, one deadline, one database, but Notifications and Reconciliation must become event-driven (brief 3.4).

| Option | For | Against |
|---|---|---|
| A. Modular monolith (layered/hexagonal) | simple deploy, one DB transaction for money, easy to test | one process to scale; modules must be kept apart by discipline |
| B. Microservices per module | independent scaling and deploys | distributed transactions around money, far more Docker/CI work than the schedule allows |
| C. Modular monolith + two background consumers (chosen) | money path stays in one transaction; slow, retry-heavy work (SMS, re-query, reconciliation) leaves the request path | a broker and a worker process to run |

**Decision:** C. The API process owns the money path. The `worker` process (same image) runs Notifications, re-query and Reconciliation from events.
**Consequences:** a failing SMS provider or a slow settlement file cannot slow a payment; we must run Redis and make every consumer idempotent.
