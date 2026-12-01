# src/app

## Overview

Next.js App Router tree: root layout and `globals.css` design tokens, the authenticated `(app)` route group, `/login`, and JSON API route handlers under `api/`.

## Interface

- Pages (`(app)` group, wrapped by `(app)/layout.tsx` and `(app)/error.tsx`): `/` (dashboard), `/orders` (`orders/(list)`), `/orders/[orderId]`, `/finance`, `/finance-summary` (Amazon's monthly summary by account type, `?month=YYYY-MM`), `/returns-to-mark`, `/data-quality`, `/sync-health`, `/sku-costs`, `/design` (dev only). `loading.tsx` exists for orders list, finance, finance-summary, returns-to-mark, data-quality, sync-health and sku-costs.
- `/login` (`login/page.tsx`).
- API handlers:
  - `GET /api/health` (public, `force-dynamic`, returns `HealthResponse`)
  - `POST /api/auth/login`, `POST /api/auth/logout`
  - `POST /api/session/account` (switch active seller account)
  - `POST /api/sku-costs`, `POST /api/sku-costs/bulk`
  - `POST /api/order-cost-treatment`
  - `GET /api/orders/[orderId]/raw-payload`

## Invariants

- `/design` calls `notFound()` when `NODE_ENV === "production"` (`(app)/design/page.tsx`).
- POST handlers for login, session/account, sku-costs, sku-costs/bulk and order-cost-treatment call `rejectUnsafeJsonWrite` (JSON Content-Type and same origin). Logout calls only `rejectCrossOrigin`, with no Content-Type check (`api/auth/logout/route.ts:16`).
- sku-costs, sku-costs/bulk, order-cost-treatment and raw-payload call `requireApiSession` and then `resolveApiSellerAccount`. session/account calls only `requireApiSession`, then checks the requested ID against `listSellerAccounts` (`api/session/account/route.ts:20,45`).
- Pages read synced data from the database only; no SP-API calls.

## Side Effects

- `login`: `createWebSession`, `pruneWebSessions`; `logout`: `revokeWebSession` (`@amazonxbaj/db`); both set/clear the session cookie.
- `sku-costs`: `upsertSkuCost` / `bulkUpsertSkuCosts`.
- `order-cost-treatment`: `setOrderCostTreatment` (whole order) or `setOrderItemCostTreatment` (one item); an `OrderNotFoundError` becomes a not-found response (`api/order-cost-treatment/route.ts:65-78`).
- Reads: raw-payload uses `getOrderRawPayload`; session/account uses `listSellerAccounts`.

## Verification

- Run: `pnpm --filter @amazonxbaj/web test`
