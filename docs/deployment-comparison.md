# Deployment comparison

| | Local (docker compose on a team laptop / self-hosted runner) | Cloud VM (e.g. one VM running compose) | Managed containers (e.g. ECS / Cloud Run + managed Postgres/Redis) |
|---|---|---|---|
| Cost | ~0 (own hardware) | low, fixed monthly | pay per use, higher at steady load; managed DB/Redis add cost |
| Scaling | none beyond the machine | vertical; manual horizontal | automatic horizontal scaling of app and worker |
| Risk | laptop off = system down; no backups unless set up | single VM is a single point of failure; you patch the OS | vendor lock-in, more config; best availability and backups |
| Rollback | `scripts/rollback.sh` (previous image tag) | same script | previous task revision |

Our choice for the course is local compose: cheapest and enough to demo. For real money, managed containers with managed PostgreSQL would be the safer path.
