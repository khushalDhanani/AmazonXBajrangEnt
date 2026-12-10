# Drift report — 2026-11-30

Contracts written by `egm-bootstrap` checked against the source. Only differences are listed. Read-only: no source or README was changed by this check.

## README.md (Blueprint section)

No drift detected.

## apps/web/README.md

- Says public paths are `/api/health`, `/api/auth/login`, `/api/auth/logout` and `/login`. Only the first three are in `PUBLIC_PATHS` (`src/proxy.ts:4`); `/login` passes through a separate check after token verification (`src/proxy.ts:18-20`).
- Says pages redirect to `/login?next=...`; `next` is omitted when the target is `/` (`src/proxy.ts:28-30`).

## apps/web/src/app/README.md

- Wrong: "every POST handler calls `rejectUnsafeJsonWrite`/`rejectCrossOrigin`". Logout calls only `rejectCrossOrigin`, no Content-Type check (`api/auth/logout/route.ts:12,16`).
- Wrong: `session/account` is listed as using `resolveApiSellerAccount`; it uses `requireApiSession` then `listSellerAccounts` (`api/session/account/route.ts:10,20`).
- Missing: `order-cost-treatment` writes via `setOrderCostTreatment` / `setOrderItemCostTreatment` and catches `OrderNotFoundError` (`api/order-cost-treatment/route.ts:1-5`).
- Missing side effects: reads by `getOrderRawPayload` (raw-payload route) and `listSellerAccounts` (session/account).

## apps/web/src/server/README.md

- Imprecise: "exits on pending migrations". `refuseToStartIfSchemaBehind` exits on any error from `checkDatabaseSchema` (`schema-check.ts:44-47`); today that is only `PendingMigrationsError` (`schema-check.ts:36`).
- Missing: with `DATABASE_URL` unset the schema check only warns (`schema-check.ts:21-23`).
- Missing: `getServerNow` treats unset `SPAPI_MODE` as mock (`clock.ts:6`) and ignores an unparseable `DASHBOARD_NOW_ISO` (`clock.ts:10`).
- Missing export: `LoginRateLimitOptions` (`login-rate-limit.ts:4`).

## apps/web/src/lib/README.md

- Missing exports: `ParsedInrInput`, `ParsedGstRateInput` (`inr-input.ts:3,38`).
- Missing: `finance-query.ts` re-exports the `inr-input` helpers (`finance-query.ts:8-14`).

## apps/web/src/components/README.md

- Missing exports of `status-badge.tsx`: `ORDER_STATUSES`, `DERIVED_ORDER_STATUSES`, `PACKAGE_STATUSES`, `getStatusPresentation` (`status-badge.tsx:47-55`).
- Incomplete: client `/api` calls are `/api/health`, `/api/session/account`, `/api/auth/logout`, `/api/sku-costs`, `/api/sku-costs/bulk`, `/api/auth/login` (`api-health-indicator.tsx:24`, `session-controls.tsx:36,78`, `sku-costs-table.tsx:74,95`, `login-form.tsx:23`).

## apps/web/src/components/ui/README.md

- Incomplete: `badgeVariants` also has `default`, `secondary`, `destructive`, `outline`, `ghost`, `link`, which use shadcn theme tokens, not `status-*` (`badge.tsx:11-17`).
- Missing export names for `dialog.tsx`, `sheet.tsx`, `dropdown-menu.tsx`, `select.tsx`.

## apps/web/src/components/order-detail/README.md

- Wrong input types: `buildProfitWaterfall` takes `OrderFinanceSummary` and `OrderProfit` (`waterfall.ts:28-31`); `buildItemCostRows` takes `Pick<>`s of `OrderDetail` / `OrderFinanceDetail` plus `ItemReturnState` (`item-rows.ts:1-4,97-99`).
- Incomplete: builders also use `src/lib` helpers (`PROFIT_UNAVAILABLE_LABELS`, `formatStoredAmount`, `formatGstRateInput`, `formatPaiseInput`).

## apps/worker/README.md

- Missing: returns reports are skipped entirely in mock mode (`src/runtime.ts:176-179`).
- Missing: the 13 env vars read by `loadWorkerConfig` (`src/config.ts:89-107`).
- Missing: first listings run waits 24h unless `LISTINGS_SYNC_ON_START=true` (`src/index.ts:56-64`).

## apps/worker/src/sync/README.md

- Missing exports: `FINANCES_LEASE_TTL_SECONDS`, `LISTINGS_LEASE_TTL_SECONDS`, `ListingsSyncTrigger`, and the client `Pick` types (`OrdersClient`, `FinancesClient`, `ListingsClient`, `CatalogClient`, `BackfillClient`).
- Imprecise: the backfill remote-database guard is the `--allow-remote-db` flag; local hosts are `localhost`, `127.0.0.1`, `[::1]` (`orders-backfill.ts:163,190-192`).

## apps/worker/src/sync/returns-reports/README.md

No drift detected.

## packages/spapi/README.md

- Wrong label: `ListingItem` and `CatalogItem` are listed under "Schemas" but are types only (`src/listings.ts:30,56`); their schemas are not exported.
- Missing exported types: `ReportRow`, `Report`, `ReportDocument`, `ReportRequest`, `ReportDownload`, `DownloadReportOptions`, `FinanceTransaction`, `FinanceBreakdown`, `SyncOrdersOptions` (`src/index.ts`).

## packages/db/README.md

- Missing internal module: `src/display-status.ts` (`computeDisplayStatusSql`, `refreshOrderDisplayStatus`); not re-exported from `src/index.ts`.

## packages/shared/README.md

No drift detected.

## Not checked

- Full bodies of `session.ts`, `auth.ts`, `format.ts`, web components, db query internals, and the "upserts are idempotent" claim were matched by grep or partially read only.
- Whether the closed unions in `shared/src/orders.ts` match Amazon's OpenAPI model (needs network).
