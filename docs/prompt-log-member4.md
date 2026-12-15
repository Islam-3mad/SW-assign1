# Prompt log - Islam (Biller Integration, Background Jobs, DevOps)

Merge these rows into `docs/prompt-log.md`. Fill in your real tool/model names and dates; the verdicts below describe what actually happened.

| Date | Author | Stage | Tool and model | Prompt (summary) | Summary of answer | Verdict |
|---|---|---|---|---|---|---|
| 2026-12-15 | Islam | Code | (AI tool) | "Write my part of PayLink (adapters, callbacks, re-query, reconciliation, notifications, Docker, CI) from the team split." | A full Python/FastAPI project | **Rejected as delivered**: the team fixed Node.js/Express in Phase 1 and the repo is Node. I ported it to JavaScript instead of mixing languages. |
| 2026-12-15 | Islam | Review | Claude | Review the generated project against the brief and the repo | Found: notification retries were 3 attempts, brief says 3 retries after the first (4 attempts) | **Fixed**: `maxRetries = 3`, attempts = 4, test asserts 4 calls |
| 2026-12-15 | Islam | Review | Claude | Same review | The TopUpNet callback endpoint accepted anyone's "success" | **Fixed**: optional `X-Callback-Token` check, 401 without it, tested |
| 2026-12-15 | Islam | Review | Claude | Same review | Python amounts used Decimal; the wallet module uses integer cents | **Fixed**: adapters/events/reconciliation use cents; strings only at biller and event boundaries |
| 2026-12-15 | Islam | Tests | Claude | Write tests for hard cases 2, 3, 5, 6, 7, 8 against real mock servers | Tests using the mocks | **Accepted** after running them (126 tests pass, 85% line coverage of `src/`) |
