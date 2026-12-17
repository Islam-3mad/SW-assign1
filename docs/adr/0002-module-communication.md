# ADR-0002: How modules communicate

| Option | For | Against |
|---|---|---|
| A. Direct calls everywhere | simplest | Notifications/Reconciliation would block or fail the payment |
| B. In-process event bus only | no extra service | worker and API are different processes; events lost on restart |
| C. Redis Streams with a consumer group (chosen) | durable, at-least-once, consumer groups, tiny to run in compose | not exactly-once; needs idempotent consumers |
| D. RabbitMQ / Kafka | richer routing / throughput | heavier than this project needs |

**Decision:** synchronous calls on the money path (payment -> adapter -> wallet); **events** for everything after a committed state change.
Events: `PaymentCompleted|Failed|Unknown`, `SettlementFileReceived`, `ReconciliationCompleted` (`src/shared/events.js`).
The same `InMemoryEventBus` implements the same interface for tests. A failing subscriber is logged, never propagated.
**Consequences:** delivery is at-least-once, so `notification_deliveries(event_type, payment_ref, channel)` and `biller_callbacks(dedupe_key)` are UNIQUE and consumers skip repeats.
A poison message is acknowledged and logged so it cannot block the stream.
