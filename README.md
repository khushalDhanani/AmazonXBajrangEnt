# Amazon India Seller Dashboard

Monorepo for the Amazon India seller dashboard (orders, shipping, fees, GST).

## Blueprint

System boundaries. Each package has its own contract README (interface, invariants, side effects).

- [`apps/web`](./apps/web/README.md): Next.js dashboard; reads synced data from PostgreSQL only, never calls SP-API.
- [`apps/worker`](./apps/worker/README.md): background sync of orders, finances, listings and returns reports into PostgreSQL.
- [`packages/spapi`](./packages/spapi/README.md): the only code that calls Amazon SP-API; `SPAPI_MODE` defaults to `mock`.
- [`packages/db`](./packages/db/README.md): schema, migrations and repository helpers; imports only `shared`.
- [`packages/shared`](./packages/shared/README.md): shared Orders types and IST day helpers; imports no workspace package.

Global invariants: UI never calls SP-API while serving a page; rate limits are shared per seller account through Redis; money is integer minor units, missing is `null`, never zero; schema changes only through generated migrations.

Shared resources: PostgreSQL (port 5433), Redis (port 6379), Amazon SP-API (EU endpoint, worker only).

## Prerequisites

- **Node.js** >= 20 (LTS)
- **pnpm** >= 10
- **Docker** and **Docker Compose**

## Setup

1. Copy `.env.example` to `.env` and fill in your credentials (never commit `.env`):

   ```bash
   cp .env.example .env
   ```

2. Start PostgreSQL and Redis:

   ```bash
   docker compose up -d
   ```

   - PostgreSQL listens on `localhost:5433`
   - Redis listens on `localhost:6379`

3. Install dependencies:

   ```bash
   pnpm install
   ```

### Database outside Docker (managed Postgres)

Migration `0008` runs `CREATE EXTENSION IF NOT EXISTS "pg_trgm"` (for order search). On a
managed database the app's user may not be allowed to create extensions, so have a database
admin create it once, before the first `pnpm db:migrate`:

```sql
CREATE EXTENSION IF NOT EXISTS pg_trgm;
```

Some providers must allow the extension first (on Azure, add `PG_TRGM` to the
`azure.extensions` server parameter). The local Docker database needs none of this.

Migration `0008` also fills `orders.display_status` for every existing order in one `UPDATE`.
That is instant on a new or small database. Before migrating a large database that already has
orders and has not applied `0008`, plan to run that fill as a separate batched script instead.

## Amazon SP-API (Orders API v2026-01-01)

The integration lives in `packages/spapi` (client, LWA auth, HTTP, retries, rate limits) and
`apps/worker` (database sync). It uses Orders API **v2026-01-01** (`searchOrders`, `getOrder`);
v0 is not used.

### Modes

`SPAPI_MODE` is `mock` by default: no request leaves your machine and the client returns **no
orders**. The project contains no sample or invented orders, so the dashboard only ever shows data
synced from Amazon. `sandbox` and `live` call Amazon and need the LWA credentials below. Switch
modes only with explicit approval.

### 1. Register an app (private developer)

1. Sign in to Seller Central, open the menu, choose **Apps and Services**, then **Develop Apps**.
2. Complete the developer registration form, including the **Roles** that apply to your
   organization (see [Roles in the Selling Partner API](https://developer-docs.amazon.com/sp-api/docs/roles-in-the-selling-partner-api)),
   your use cases and security controls, then choose **Register**.
3. Wait for the Developer Profile review. If Amazon asks for more information, reply within five
   days so the case isn't closed.

Source: [Register as a Private SP-API Developer](https://developer-docs.amazon.com/sp-api/docs/register-as-a-private-developer).

### 2. Roles

- Buyer personal data (buyer name and email, delivery address, gift messages) needs restricted
  roles such as **Direct-to-Consumer Shipping (Restricted)** or the **Tax** roles. In v2026-01-01
  no Restricted Data Token is needed, only the roles
  ([Access Orders PII](https://developer-docs.amazon.com/sp-api/docs/access-orders-pii)).
  This project **never requests** buyer data: the client rejects `includedData` `BUYER` and
  `RECIPIENT`.
- The docs I checked do not name the role required for non-PII `searchOrders` and `getOrder`
  calls. Confirm it in the roles documentation for your use case before registering.

### 3. Get a refresh token (self-authorization)

1. On the **Authorize application** page in Seller Central (Develop Apps), choose
   **Authorize app** for the selling-partner account. This generates a refresh token.
2. You must be the Primary User of the Seller Central account.
3. Store the refresh token like a password. Put it only in `.env`, never in code or commits.

Source: [Authorize Private Applications](https://developer-docs.amazon.com/sp-api/docs/self-authorization).

### 4. Configure `.env`

| Variable                             | Value                                                                  |
| ------------------------------------ | ---------------------------------------------------------------------- |
| `SPAPI_MODE`                         | `mock` (default), `sandbox` or `live`                                  |
| `LWA_CLIENT_ID`, `LWA_CLIENT_SECRET` | Your app's LWA credentials                                             |
| `SP_API_REFRESH_TOKEN`               | The refresh token from step 3                                          |
| `SP_API_ENDPOINT`                    | `https://sellingpartnerapi-eu.amazon.com` (India uses the EU endpoint) |
| `MARKETPLACE_ID`                     | `A21TJRUUN4KGV` (Amazon.in)                                            |
| `APP_USER_AGENT`                     | Sent as `user-agent` on every SP-API request                           |

The client exchanges the refresh token at `https://api.amazon.com/auth/o2/token`, caches the
access token, refreshes it 60 seconds before `expires_in` runs out, and sends it in the
`x-amz-access-token` header
([Connecting to the SP-API](https://developer-docs.amazon.com/sp-api/docs/connecting-to-the-selling-partner-api)).

### 5. Fetch and sync orders

- Print order summaries for an updated-time window (mock mode only, so it prints no orders until
  live syncing is approved):

  ```bash
  pnpm --filter @amazonxbaj/spapi orders:sync --since 2026-11-01T00:00:00Z \
    [--until <ISO time>] [--included-data FULFILLMENT,PACKAGES]
  ```

- Sync into PostgreSQL with a stored cursor (the worker):

  ```bash
  pnpm db:seed
  pnpm --filter @amazonxbaj/worker sync:once
  ```

  The first run backfills `SYNC_BACKFILL_DAYS` by created time. Later runs use
  `lastUpdatedAfter = cursor`, and the cursor is stored as the run start minus
  `SYNC_OVERLAP_MINUTES` so no update is missed. Saves are idempotent upserts keyed on the order
  ID. The cursor moves past a time window only after all its pages are fetched; an order that
  fails is kept in `order_sync_failures` and retried, and does not hold the cursor back.

In code, `syncOrders(client, { since, until, marketplaceIds, includedData })` from
`@amazonxbaj/spapi` yields schema-validated orders across all pages.

### Behaviour

- **includedData:** omitted by default (basic order information). The 11 values from the OpenAPI
  model are typed; `BUYER` and `RECIPIENT` are rejected before any request.
- **Pagination:** `nextToken` is passed back as `paginationToken` until it runs out. Every page
  repeats all the first request's parameters, including `includedData` (pages sent without it
  come back without those datasets). Tokens are kept in
  memory only (they expire after 24 hours).
- **Rate limits:** `searchOrders` 0.0056 requests/s (burst 20) and `getOrder` 0.5 requests/s
  (burst 30), from the OpenAPI model. The client lowers its limit when `x-amzn-RateLimit-Limit`
  is lower. Non-mock worker syncs share one Redis bucket per seller account.
- **Retries:** HTTP 429 and 5xx (and timeouts) are retried up to 4 attempts with exponential
  backoff and jitter, honouring `Retry-After`. Other 4xx are not retried. Each response's
  `x-amzn-RequestId` is logged, including on every failure.
- **v2026-01-01 values:** `fulfilledBy` is `MERCHANT` / `AMAZON` (v0 `MFN` / `AFN`). The v0
  `IsPrime` and `IsBusinessOrder` flags are `programs` values `PRIME` and `AMAZON_BUSINESS`.
  Merchant-fulfilled tracking is in `packages[]`. Statuses are `UPPER_SNAKE_CASE`.
- **Order age:** the Orders API does not return orders more than two years old, except in the
  JP, AU and SG stores (data from 2016 on) (Orders v2026-01-01 OpenAPI model, `info.description`).
- **Returns and delivery:** see [Returns reports](#returns-reports). Orders show "Returned" or
  "Partially returned" next to Amazon's status (which is never changed), "Delivered" for
  merchant orders whose packages are all delivered, and "Delivery unknown" for FBA orders.
- **Not built:** event-driven sync through `ORDER_CHANGE` notifications. It would need the
  Notifications API and an Amazon SQS or EventBridge destination; polling is used instead.

## Returns reports

The worker ingests returns through the Reports API 2021-06-30: `createReport`, then polling
`getReport` with exponential backoff and jitter, then `getReportDocument` and an immediate
download (the presigned URL expires after five minutes), gunzipped when `compressionAlgorithm`
is `GZIP`. It runs once a day, and on demand with the commands below. Mock mode makes no
requests.

### Report types and roles

| Report type                                                                                                                                                                                                          | Stored as                         | Roles                                                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------- |
| `GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE` (always)                                                                                                                                                                 | `returns_mfn` (typed), raw file   | Inventory and Order Tracking, Direct to Consumer Shipping (Restricted)                |
| `GET_XML_RETURNS_DATA_BY_RETURN_DATE`, `GET_XML_MFN_PRIME_RETURNS_REPORT`, `GET_CSV_MFN_PRIME_RETURNS_REPORT`, `GET_XML_MFN_SKU_RETURN_ATTRIBUTES_REPORT`, `GET_FLAT_FILE_MFN_SKU_RETURN_ATTRIBUTES_REPORT` (opt-in) | raw file only                     | As above; the Prime reports and the flat-file SKU attributes report also need Pricing |
| `GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA`, `GET_FBA_REIMBURSEMENTS_DATA` (opt-in)                                                                                                                                  | `fba_report_rows` (raw), raw file | Pricing, Amazon Fulfillment                                                           |
| `GET_FBA_FULFILLMENT_CUSTOMER_SHIPMENT_REPLACEMENT_DATA` (opt-in)                                                                                                                                                    | `fba_report_rows` (raw), raw file | Amazon Fulfillment                                                                    |

Request these roles when you register the app (step 1 above). The seller-fulfilled reports
exclude FBA returns and returnless refunds, and cover at most 60 days per request.

### Settings (`.env`)

| Variable                       | Meaning                                                                          |
| ------------------------------ | -------------------------------------------------------------------------------- |
| `RETURNS_LOOKBACK_DAYS`        | First run of a report type starts this many days back (default 60)               |
| `RETURNS_OVERLAP_DAYS`         | Each later run starts this many days before the high-water mark (default 2)      |
| `RETURNS_OPTIONAL_MFN_REPORTS` | Comma-separated optional seller-fulfilled report types (default none)            |
| `RETURNS_FBA_ENABLED`          | `true` also requests the three FBA reports (default `false`)                     |
| `REPORTS_CHARSET`              | Charset for report files; empty uses Content-Type, else UTF-8, else windows-1252 |

### Commands

```bash
pnpm --filter @amazonxbaj/worker returns:sync [--dry-run]
pnpm --filter @amazonxbaj/worker returns:backfill --from 2026-06-01 --to 2026-11-30 --types mfn,fba [--dry-run]
pnpm --filter @amazonxbaj/worker returns:reparse [--apply]
```

- `returns:sync` runs one scheduled pass: per report type, from its high-water mark minus the
  overlap to now, in windows of at most 60 days.
- `returns:backfill` requests an Asia/Kolkata date range (`--to` inclusive). `mfn` means the
  flat file plus any optional MFN reports; `fba` means the three FBA reports.
- `--dry-run` requests and parses the reports but writes nothing.
- `returns:reparse` rebuilds `order_returns` from the stored raw rows, with no Amazon calls.

### Tables

- `report_runs`: one row per request and window, with Amazon's `processingStatus`, or
  `TIMED_OUT` / `FAILED`. `CANCELLED`, `FATAL` and any undocumented status are recorded and
  never crash the run; that window's high-water mark does not move, so it is requested again.
- `raw_report_files`: the document bytes exactly as downloaded, with compression, charset,
  size and SHA-256, so any report can be re-parsed.
- `returns_mfn`: one row per returned order item, with every column of the real India header.
  Key: order ID, order item ID, return request date and Amazon RMA ID, so two returns of one
  item on the same day are two rows. Many rows have no RMA ID; those share one key (`NULLS NOT
DISTINCT`), so a later report updates the row.
  Unknown columns, and values that cannot be typed (for example an amount without a currency
  code), are kept as text in `extra`. Return type, reason, policy, resolution, status, A-to-Z
  and SafeT claim fields are Amazon's text as sent; `returns_mfn_distinct_values` lists their
  distinct values with counts.
- `fba_report_rows`: FBA rows kept raw. No FBA report with data has been seen for this account
  yet, so no typed columns are defined.

Re-running the same range is idempotent: data tables keep the same row counts (only
`report_runs` and `raw_report_files` record each new request), and a later report updates a
return's row instead of adding one.

### Differences from common assumptions

- `DONE_NO_DATA` is not a documented status in Reports API 2021-06-30; the documented ones are
  `IN_QUEUE`, `IN_PROGRESS`, `DONE`, `CANCELLED` and `FATAL`. Amazon documents `CANCELLED` as
  either an explicit cancellation before processing or an automatic one when there is no data
  ([Verify that report processing is complete](https://developer-docs.amazon.com/sp-api/docs/verify-that-report-processing-is-complete)).
  The status does not say which, so it is never treated as "no data".
- The India flat file does contain SafeT claim columns next to `A-to-Z Claim`.
- The docs do not state India availability for the seller-fulfilled returns reports; the flat
  file works for this account.
- Waiting uses polling. A `REPORT_PROCESSING_FINISHED` (SQS) consumer is a marked extension
  point in `packages/spapi/src/client.ts` (`downloadReport`) and is not built.

## Commands

- Run web (http://localhost:3001) and worker together:

  ```bash
  pnpm dev
  ```

- Build all packages:

  ```bash
  pnpm build
  ```

- Lint all packages:

  ```bash
  pnpm lint
  ```

- Typecheck all packages:

  ```bash
  pnpm typecheck
  ```

- Check / format code with Prettier:

  ```bash
  pnpm format:check
  pnpm format
  ```

- Stop PostgreSQL and Redis containers:

  ```bash
  docker compose down
  ```

## Backup and restore

The app database lives in the Docker volume `postgres_data`. Both commands run the Postgres tools
inside the `postgres` container, so they need no password on this machine and never read `.env`.

- Back up now (custom-format dump to `~/AmazonXBaj-backups`; backups older than 14 days are deleted
  after a successful dump):

  ```bash
  pnpm db:backup
  ```

- Check that the newest backup restores (into the scratch database `seller_dashboard_restore_check`,
  dropped afterwards). It fails on a restore error, a missing table or a different migration count,
  lists row counts, and writes `restore-check-<UTC time>.log` next to the backups:

  ```bash
  pnpm db:restore-check
  ```

  Pass a file to check an older backup: `pnpm db:restore-check ~/AmazonXBaj-backups/<file>.dump`.

### Daily backup at 02:00 (macOS launchd)

Save this as `~/Library/LaunchAgents/com.amazonxbaj.db-backup.plist`, replacing `/path/to/AmazonXBaj`
and `/Users/<you>`. launchd runs a missed backup when the Mac wakes up; Docker must be running.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.amazonxbaj.db-backup</string>
  <key>ProgramArguments</key>
  <array><string>/path/to/AmazonXBaj/scripts/db-backup.sh</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>2</integer><key>Minute</key><integer>0</integer></dict>
  <key>StandardOutPath</key><string>/Users/&lt;you&gt;/AmazonXBaj-backups/backup.log</string>
  <key>StandardErrorPath</key><string>/Users/&lt;you&gt;/AmazonXBaj-backups/backup.log</string>
</dict>
</plist>
```

Then load it:

```bash
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.amazonxbaj.db-backup.plist
```

### Restoring the real database (destructive)

This replaces the contents of the app database with the backup. Stop the app first so nothing writes
during the restore, then start it again:

```bash
docker compose stop web worker
docker compose exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --exit-on-error' < ~/AmazonXBaj-backups/<file>.dump
docker compose start web worker
```

Backups stay on this machine: they do not protect against losing the disk or the Mac.
