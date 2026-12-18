# PayLink
Student backend: Node.js, Express, PostgreSQL, Redis and three mock billers.

## Run (Docker Desktop required)
From this folder:

```sh
docker compose up -d --build
curl http://localhost:3000/
```

Existing database volumes need the new migration (fresh volumes apply it automatically):
`docker compose exec -T db psql -U postgres -d appdb -f /docker-entrypoint-initdb.d/40-accounts.sql`

## Demo using Postman
1. POST http://localhost:3000/accounts/register with JSON `{"name":"Sara","phone":"01012345678"}` (use a new phone each run). Copy token.
2. Set Authorization: Bearer token for subsequent calls.
3. POST /wallet/topups with header Idempotency-Key: topup-1 and JSON `{"amount":"1000.00","method":"card","cardToken":"tok_demo"}`.
4. POST /payments/inquiry with `{"billerCode":"electroco","fields":{"meter_number":"12345"}}`.
5. POST /payments with header Idempotency-Key: pay-1 and the inquiry fields plus `"amount":"350.00"` (use the actual inquiry amount).
6. GET /wallet/balance and GET /payments/{id}; repeat payment with same key to check deduplication.
7. GET /openapi.json for the preliminary API contract.

Tests: `npm ci`, `npm run lint`, `npm run test:coverage` (Node 22). For PostgreSQL tests set DATABASE_URL to postgres://postgres:postgres@localhost:5433/appdb.

This is a classroom demo, not production authentication. Registration issues a bearer token; admin/support accounts and tokens must be provisioned separately. See docs/phase2-review.md for remaining gaps.
