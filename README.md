# Amazon India Seller Dashboard

Monorepo for the Amazon India seller dashboard (orders, shipping, fees, GST).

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
  ID, and the cursor moves only after a fully successful run.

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
- **Not confirmed:** the claim that orders older than 2 years are not returned (except in JP, AU
  and SG) does not appear in the Orders documentation I checked. Verify it before relying on it.
- **Returns and delivery:** the worker pulls the MFN and FBA returns reports once a day for the
  last `RETURNS_LOOKBACK_DAYS` (default 60), in windows of at most 60 days, with retries and the
  shared rate limits. FBA returns are saved per return event; MFN rows are stored raw until their
  column headers are verified. Orders show "Returned" or "Partially returned" next to Amazon's
  status (which is never changed), "Delivered" for merchant orders whose packages are all
  delivered, and "Delivery unknown" for FBA orders. Run `pnpm db:migrate` to create the
  `order_returns` table.
- **Not built:** event-driven sync through `ORDER_CHANGE` notifications. It would need the
  Notifications API and an Amazon SQS or EventBridge destination; polling is used instead.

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
