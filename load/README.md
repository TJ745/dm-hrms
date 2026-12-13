# Load tests (k6, D22)

Phase 17 scripts for the performance targets of PRD §12.4. They run against a deployed
environment (staging, Phase 18) before launch and then monthly (TESTING.md §2), never against
production. The payroll target (1,000 employees in under 60 s) is checked by
`apps/web/test/integration/performance.integration.test.ts` instead, since it runs in the worker.

| Script | What it checks | Threshold |
|---|---|---|
| `pages.js` | Standard pages and list pages for signed-in members | p95 < 500 ms, < 1% errors |
| `mobile-burst.js` | The morning burst: employees open the app, check today, punch in | p95 < 500 ms, < 1% errors |

## Inputs (environment variables)

| Variable | Used by | Meaning |
|---|---|---|
| `BASE_URL` | both | e.g. `https://staging.example.com` |
| `TENANT_SLUG` | both | the load-test tenant |
| `SESSION_COOKIES` | pages.js | file with one `name=value` session cookie per line (HR and manager members) |
| `BEARER_TOKENS` | mobile-burst.js | file with one mobile bearer token per line (employee members) |
| `VUS`, `DURATION` | both | optional overrides of the default load |

The tenant should hold 10,000 employees (the NFR's upper size), seeded the way the payroll
performance test copies employees, with member accounts signed in once to collect the cookies
and tokens.

```sh
k6 run -e BASE_URL=... -e TENANT_SLUG=... -e SESSION_COOKIES=cookies.txt load/pages.js
k6 run -e BASE_URL=... -e TENANT_SLUG=... -e BEARER_TOKENS=tokens.txt load/mobile-burst.js
```

Without a local k6, the official image works the same way:
`docker run --rm -i -v "$PWD/load:/load" grafana/k6 run /load/pages.js ...`
