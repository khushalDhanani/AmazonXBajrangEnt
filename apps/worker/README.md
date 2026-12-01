# @amazonxbaj/worker Blueprint

## System Overview

Long-running background process that syncs Amazon SP-API data (orders, returns reports, finances, listings) into Postgres on schedules. The web app reads only the synced data.

## Local Interface & Invariants

- `src/index.ts`: refuses to start if migrations are pending, then starts schedulers: orders (`syncIntervalMinutes`), returns (24h), finances (`financesSyncIntervalMinutes`), the monthly finance summary (24h; skipped in mock mode), listings (24h, only with `SYNC_SCHEDULE_ENABLED=true` and a usable `SPAPI_SELLER_ID`; its first run waits 24h unless `LISTINGS_SYNC_ON_START=true`, `src/index.ts:44-71`).
- In mock mode the returns run is skipped entirely and logs "Returns reports skipped: SPAPI_MODE is mock" (`src/runtime.ts:176-179`).
- `src/runtime.ts`: `createWorkerRuntime()` wires database, SP-API clients and a Redis rate limiter per seller account (outside mock mode); `configuredReturnsReportTypes`.
- `src/scheduler.ts`: `startScheduler`, `createShutdownHandler`, `FORCE_EXIT_MS` (abort in-flight run on shutdown).
- `src/config.ts`: `loadWorkerConfig` returning `WorkerConfig`.
- One-shot CLIs (package scripts): `sync:once`, `finances:sync`, `listings:sync`, `catalog:sync`, `seller-id:check` (no Amazon call, never prints the value), `returns:sync`, `returns:backfill`, `returns:reparse` (no Amazon call; dry run unless `--apply`), `orders:backfill` (dry run unless `--execute`).

## Worker settings (environment variables)

Read by `loadWorkerConfig` (`src/config.ts:85-107`). All are optional: an unset or empty value uses the default. These are tuning settings, not secrets. Integers must be whole numbers at or above the minimum, and booleans must be `true` or `false`; anything else stops the worker with an error naming the variable.

| Variable                            | Purpose                                                                                                                                                                                                                                             | Required | Default                                |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------------- |
| `SYNC_INTERVAL_MINUTES`             | Minutes between scheduled orders syncs (min 1)                                                                                                                                                                                                      | Optional | 15                                     |
| `SYNC_BACKFILL_DAYS`                | Days back the first orders sync starts when an account has no cursor (min 1)                                                                                                                                                                        | Optional | 30                                     |
| `SYNC_OVERLAP_MINUTES`              | Minutes each orders sync re-reads before the last cursor (min 0)                                                                                                                                                                                    | Optional | 5                                      |
| `RETURNS_LOOKBACK_DAYS`             | Days back a returns report type with no high-water mark starts (min 1)                                                                                                                                                                              | Optional | 60                                     |
| `RETURNS_OVERLAP_DAYS`              | Days before the high-water mark each returns run re-requests, for late status changes (min 0)                                                                                                                                                       | Optional | 2                                      |
| `RETURNS_OPTIONAL_MFN_REPORTS`      | Comma-separated optional seller-fulfilled returns reports to request; must be values of `OPTIONAL_MFN_RETURNS_REPORT_TYPES`                                                                                                                         | Optional | none                                   |
| `RETURNS_FBA_ENABLED`               | Also request the FBA returns, replacements and reimbursements reports                                                                                                                                                                               | Optional | `false`                                |
| `REPORTS_CHARSET`                   | Charset for report documents that overrides Content-Type and detection                                                                                                                                                                              | Optional | not set (use Content-Type / detection) |
| `FINANCES_SYNC_INTERVAL_MINUTES`    | Minutes between scheduled finances syncs (min 1)                                                                                                                                                                                                    | Optional | 60                                     |
| `FINANCES_LOOKBACK_DAYS`            | Days back the finances sync re-checks orders updated, or with returns updated, in that period; orders with no finance rows yet or with funds still `DEFERRED` are always included (min 1; `packages/db/src/finances.ts:listOrderIdsForFinanceSync`) | Optional | 30                                     |
| `RAW_PAYLOAD_RETENTION_DAYS`        | Days superseded `raw_payloads` rows are kept; the latest version per entity and returns report rows are kept (min 1)                                                                                                                                | Optional | 90                                     |
| `ORDER_SYNC_FAILURE_RETENTION_DAYS` | Days a resolved `order_sync_failures` row and its payload are kept before deletion (min 1)                                                                                                                                                          | Optional | 30                                     |
| `SYNC_SCHEDULE_ENABLED`             | Enables the 24h listings sync schedule; off means no automatic listings calls                                                                                                                                                                       | Optional | `false`                                |
| `LISTINGS_SYNC_ON_START`            | With the schedule enabled, run the first listings sync at start instead of after 24h                                                                                                                                                                | Optional | `false`                                |

Other variables the worker needs come from other packages and are not listed here: `DATABASE_URL` (`src/runtime.ts:83`), `SPAPI_SELLER_ID` (read by `loadSpApiConfig`, checked by `sellerIdProblem` at `src/runtime.ts:129`, and by `src/seller-id-check.ts:17`), and the SP-API settings read by `loadSpApiConfig` (see [packages/spapi](../../packages/spapi/README.md)).

## Subdirectories & System Boundaries

- sync: [./src/sync/README.md](./src/sync/README.md) - per-stream sync logic.
- returns-reports: [./src/sync/returns-reports/README.md](./src/sync/returns-reports/README.md) - returns report runs.

## Global Invariants

- May import `@amazonxbaj/db`, `@amazonxbaj/spapi`, `@amazonxbaj/shared` only; never `apps/web`.
- `SPAPI_MODE` defaults to `mock`; tests never call Amazon.
- Rate limits are shared per seller account through Redis.

## Global Side Effects

- Postgres (data, cursors, leases), Redis (rate limiting), Amazon SP-API (non-mock mode).

## System Verification

- Run: `pnpm --filter @amazonxbaj/worker test`
