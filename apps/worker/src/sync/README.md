# sync

## Overview

Per-stream sync logic used by the worker runtime and CLIs. Each module takes injected deps (database, a narrowed `SpApiClient` via `Pick`, logger) so tests use mocked clients.

## Interface

- `orders-sync.ts`: `syncAccountOrders`, `syncAllAccountsOrders`, `isOrderDataError`, `schemaFailureMessage`, constants `ORDERS_STREAM`, `ORDERS_INCLUDED_DATA`, `ORDERS_LEASE_TTL_SECONDS`, `ORDERS_MAX_RESULTS_PER_PAGE`, `ORDERS_MAX_PAGES`, `ORDERS_SYNC_WINDOW_MS`, `ORDERS_MIN_WINDOW_MS`, `ORDERS_MAX_ORDER_FAILURES`; types `OrdersSyncDeps`, `AccountSyncResult`, `WorkerLogger`, `OrdersClient`.
- `orders-backfill.ts`: `planBackfill`, `runBackfill`, `istDayRange`, `snapshotState`, `assertBackfillDatabaseAllowed`, `LOCAL_BACKFILL_HOSTS`; type `BackfillClient`.
- `finances-sync.ts`: `syncAccountFinances`, `syncAllAccountsFinances`, `FINANCES_STREAM`, `FINANCES_RAW_PAYLOAD_SOURCE` (`finances_v2024_06_19`), `FINANCES_LEASE_TTL_SECONDS` (30 min); type `FinancesClient`.
- `finance-summary-sync.ts`: `syncAccountFinanceSummaries`, `syncAllAccountsFinanceSummaries`, `summaryPeriods`, `FINANCE_SUMMARY_STREAM` (`finances_summary`), `FINANCE_SUMMARY_RAW_PAYLOAD_SOURCE` (`finances_summary_v2024_06_19`); type `FinanceSummaryClient`. The first run fetches from the month of the earliest order, later runs the previous and current months, each ending at yesterday in India time.
- `listings-sync.ts`: `syncAccountListings`, `syncAllAccountsListings`, `LISTINGS_STREAM`, `LISTINGS_LEASE_TTL_SECONDS` (60 min); types `ListingsSyncTrigger` (`manual` | `schedule`), `ListingsClient`.
- `catalog-sync.ts`: `syncCatalogTitles`, `syncAllAccountsCatalogTitles` (manual only); type `CatalogClient`.
- `returns-sync.ts`: `reportWindows`, `mapMfnReturnRow`, `mapFbaReturnRow`, `mapReturnRow`, `saveReturnsReportRows`, `amountMinor`, `parseMfnReportDate`, `text`.
- `account-marketplace.ts`: `resolveAccountMarketplaceId`.
- [returns-reports](./returns-reports/README.md): report-run based returns ingestion.

## Invariants

- Each stream runs under a `sync_state` lease. Orders: the cursor holds on page-limit, fetch or temporary save errors; when only individual orders fail, it still advances and those orders stay in `order_sync_failures` for retry (`orders-sync.ts:syncAccountOrders`).
- Orders `includedData` never contains `BUYER` or `RECIPIENT`; upserts are idempotent.
- Money is integer minor units (`bigint`); missing amounts stay `null`, never zero.
- Backfill never moves or resets a sync cursor and refuses a database host other than `localhost`, `127.0.0.1` or `[::1]` unless `--allow-remote-db` is passed (`orders-backfill.ts:163,190-192`).

## Side Effects

- SP-API calls through `@amazonxbaj/spapi`; Postgres writes via `@amazonxbaj/db` (orders, raw payloads, finances, listings, returns, sync state).

## Verification

- Run: `pnpm --filter @amazonxbaj/worker test`
