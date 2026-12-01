# @amazonxbaj/spapi

## Overview

The only workspace package allowed to call Amazon SP-API. It covers Orders v2026-01-01, Finances v2024-06-19 (`listTransactions`), Reports v2021-06-30 (returns reports), Listings Items and Catalog Items. It provides LWA token exchange, a retrying HTTP client, shared rate limiting (in-memory or Redis), zod response schemas and pino logging with redaction. It is server-only and may import only `@amazonxbaj/shared`. Its single entry point is `src/index.ts` (the `.` export in `package.json`).

## Interface

- Config: `loadSpApiConfig`, `SpApiConfig`, `SpApiMode`, `SPAPI_MODES` (`mock`, `sandbox`, `live`), `DEFAULT_MARKETPLACE_ID`, `DEFAULT_SP_API_ENDPOINT`, `SELLER_ID_PLACEHOLDERS`, `sellerIdProblem` [src/config.ts]
- Client: `SpApiClient`, `createSpApiClient`, `SpApiClientDependencies` [src/client.ts]
  - Orders: `searchOrders` (GET `/orders/2026-01-01/orders`), `searchAllOrderPages`, `searchAllOrders`, `getOrder` (GET `/orders/2026-01-01/orders/{orderId}`)
  - Finances: `listOrderTransactions` (GET `/finances/2024-06-19/transactions`), `listFinancialSummaries` (GET `/finances/2024-06-19/summary`)
  - Reports: `createReport`, `getReport`, `getReportDocument`, `downloadReport`, `fetchReportRows`
  - Listings and catalog: `searchAllListingsItems`, `getCatalogItem`
  - Validation: `validateSearchOrdersParams`, `validateIncludedData`, `ORDERS_INCLUDED_DATA_VALUES`, `PII_INCLUDED_DATA`, `FULFILLED_BY_VALUES` (`MERCHANT`, `AMAZON`)
- Orders sync: `syncOrders` (an async generator over `searchAllOrders` that uses `lastUpdatedAfter`) [src/sync-orders.ts]
- HTTP and auth: `SpApiHttpClient`, `AccessTokenProvider` [src/http-client.ts]; `LwaTokenClient` [src/token-client.ts]
- Rate limiting: `RateLimiter`, `TokenBucketRateLimiter`, `RedisRateLimiter`, `OPERATION_RATE_LIMITS`, `DEFAULT_RATE_LIMIT`, `parseRateLimitHeader` [src/rate-limiter.ts]
- Schemas: `orderSchema`, `orderItemSchema`, `orderPackageSchema`, `moneySchema`, `searchOrdersResponseSchema`, `getOrderApiResponseSchema`, `fulfillmentStatusSchema`, `packageStatusCodeSchema`, `salesChannelSchema`, `orderFulfillmentSchema` [src/schemas.ts]; `financeTransactionSchema`, `financeBreakdownSchema`, `listTransactionsResponseSchema`, `financialSummarySchema`, `listSummaryResponseSchema` [src/finances.ts]. The listings and catalog schemas are internal; only their types are exported (see Types).
- Types: `ListingItem`, `CatalogItem` [src/listings.ts]; `FinanceTransaction`, `FinanceBreakdown`, `FinancialSummary` [src/finances.ts]; `Report`, `ReportDocument`, `ReportRequest`, `ReportRow` [src/reports.ts]; `ReportDownload`, `DownloadReportOptions` [src/client.ts]; `SyncOrdersOptions` [src/sync-orders.ts]
- Reports helpers: `RETURNS_REPORT_TYPES`, `FBA_RETURNS_REPORT_TYPES`, `OPTIONAL_MFN_RETURNS_REPORT_TYPES`, `MFN_RETURNS_MAX_RANGE_DAYS` (60), `REPORT_PROCESSING_STATUSES`, `decodeReportBytes`, `decodeReportDocument`, `parseTabDelimitedReport` [src/reports.ts]
- Errors: `SpApiError`, `SpApiAuthError`, `SpApiTimeoutError`, `SpApiSchemaError`, `SpApiValidationError`, `SpApiReportError` [src/errors.ts]
- Logging: `createSpApiLogger`, `REDACTED_PATHS` [src/logger.ts]
- Scripts: `smoke` [src/smoke.ts] and `orders:sync` [src/sync-orders-cli.ts] (both mock mode only, by project rule)

## Invariants

- `SPAPI_MODE` defaults to `mock` [src/config.ts:spApiEnvSchema]. In mock mode the client creates no HTTP client and makes no Amazon calls. `searchOrders` returns an empty page, `getOrder` throws NotFound, and report rows are `[]` [src/client.ts:SpApiClient]. Operations that have no safe empty result (for example listings) throw `SpApiValidationError` [src/client.ts:697-702].
- `searchOrders` needs exactly one of `createdAfter` and `lastUpdatedAfter`. `createdBefore` and `lastUpdatedBefore` must be at least 2 minutes in the past [src/client.ts:validateSearchOrdersParams].
- `includedData` must be a value in `ORDERS_INCLUDED_DATA_VALUES`. `BUYER` and `RECIPIENT` are rejected [src/client.ts:validateIncludedData].
- Every SP-API request sends `x-amz-access-token` and `user-agent`. There is no AWS signing [src/http-client.ts:requestWithMeta].
- The presigned report document URL is fetched without the access token [src/client.ts:downloadReport].
- Responses that are 429 or 5xx are retried with `Retry-After` or backoff. A 429 adjusts the rate limiter [src/http-client.ts:isRetryableStatus].
- Per-operation limits come from `OPERATION_RATE_LIMITS` (for example `searchOrders` is 0.0056/s with a burst of 20). Unlisted operations use `DEFAULT_RATE_LIMIT`, which is marked unverified [src/rate-limiter.ts].
- An empty finances result means "not posted yet", never zero [src/client.ts:listOrderTransactions].
- In strict schema mode (`SPAPI_STRICT_SCHEMA`, default true), an invalid order throws `SpApiSchemaError` [src/client.ts:searchAllOrders].

## Side Effects

- Network: calls the SP-API endpoint (default `https://sellingpartnerapi-eu.amazon.com`), the LWA token endpoint and presigned report URLs, through an injectable `fetchFn`. This happens only outside mock mode.
- Redis: `RedisRateLimiter` runs Lua scripts (`HMGET`, `HSET`, `PEXPIRE`) on shared token-bucket keys [src/rate-limiter.ts].
- Reads environment variables in `loadSpApiConfig` and `LOG_LEVEL` [src/config.ts, src/logger.ts].
- Writes structured pino logs, with sensitive paths redacted [src/logger.ts].

## Verification

- Run: `pnpm --filter @amazonxbaj/spapi test`
