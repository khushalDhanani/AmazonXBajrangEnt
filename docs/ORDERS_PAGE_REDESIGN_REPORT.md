# Orders Page Redesign Report (`docs/ORDERS_PAGE_REDESIGN_REPORT.md`)

**Target URL:** `http://127.0.0.1:3001/orders`  
**Report Date:** 2026-12-10  
**Scope:** Phases 1–8 (Audit, Header & Operational Overview, Search & Filtering UX, Orders Table Redesign, Order Actions & Bulk Operations, Shipment Intelligence, Visual Refinement, and QA / Regression Testing).

---

## 1. Files Modified & Components Created

### Created

- [ORDERS_PAGE_UX_AUDIT.md](file:///Users/khushaldhanani/Desktop/AmazonXBaj/docs/ORDERS_PAGE_UX_AUDIT.md) — Phase 1 architecture & UX audit.
- [orders-summary-cards.tsx](file:///Users/khushaldhanani/Desktop/AmazonXBaj/apps/web/src/components/orders/orders-summary-cards.tsx) — Clickable operational summary cards (**All Orders**, **Unshipped**, **Shipped**, **Cancelled**, **Needs Attention**).
- [orders-filters.tsx](file:///Users/khushaldhanani/Desktop/AmazonXBaj/apps/web/src/components/orders/orders-filters.tsx) — Debounced global search with one-click clear, IST date presets, data-driven filter selects, and removable active filter chips.
- [orders-labels.ts](file:///Users/khushaldhanani/Desktop/AmazonXBaj/apps/web/src/components/orders/orders-labels.ts) — Human-readable channel/program formatters, deterministic relative time helper, and RFC-4180 CSV builder.
- [shipment-intelligence.ts](file:///Users/khushaldhanani/Desktop/AmazonXBaj/apps/web/src/components/orders/shipment-intelligence.ts) — Shipment-level indicator derivation and verifiable Needs Attention reason/deadline/action logic.
- [route.ts](file:///Users/khushaldhanani/Desktop/AmazonXBaj/apps/web/src/app/api/orders/export/route.ts) — Authenticated, seller-scoped `GET /api/orders/export` endpoint for filtered CSV export.
- Unit & integration tests:
  - [orders-labels.test.ts](file:///Users/khushaldhanani/Desktop/AmazonXBaj/apps/web/src/__tests__/orders-labels.test.ts)
  - [shipment-intelligence.test.ts](file:///Users/khushaldhanani/Desktop/AmazonXBaj/apps/web/src/__tests__/shipment-intelligence.test.ts)
  - [orders-export-route.test.ts](file:///Users/khushaldhanani/Desktop/AmazonXBaj/apps/web/src/__tests__/orders-export-route.test.ts)

### Modified

- [order-queries.ts](file:///Users/khushaldhanani/Desktop/AmazonXBaj/packages/db/src/order-queries.ts) & [index.ts](file:///Users/khushaldhanani/Desktop/AmazonXBaj/packages/db/src/index.ts):
  - Added `getOrderSummaryCounts`, `listOrderChannels`, `listOrderPrograms`, `OrderAttentionFilter` (`needs_attention`), `shipByLatest` / `deliverByLatest`, `itemsPreview`, and full `packagesPreview` on `OrderListRow`.
  - Expanded search to match `order_items.title` and `order_packages.tracking_number`, and added `program` filtering.
- [orders-query.ts](file:///Users/khushaldhanani/Desktop/AmazonXBaj/apps/web/src/lib/orders-query.ts):
  - Switched `@amazonxbaj/db` imports to `import type` (preventing browser-bundle `pg` errors).
  - Added `attention`, `program`, `activeFilterCount`, `buildOrdersDatePresets`, and `safeOrdersReturnTo`.
- [orders-table.tsx](file:///Users/khushaldhanani/Desktop/AmazonXBaj/apps/web/src/components/orders-table.tsx):
  - Added row selection checkboxes, select-all/indeterminate header checkbox, sticky left checkbox & Order ID columns, bulk actions toolbar (**Copy Order IDs**, **Export selected**, **Clear**), **Export filtered** confirmation dialog, rich product/items cell, human-readable marketplace & fulfilment/program labels, shipment indicator & copyable tracking numbers, relative + exact IST `Last updated`, and per-row `RowActionsCell` menu.
- [page.tsx](<file:///Users/khushaldhanani/Desktop/AmazonXBaj/apps/web/src/app/(app)/orders/(list)/page.tsx>) & [loading.tsx](<file:///Users/khushaldhanani/Desktop/AmazonXBaj/apps/web/src/app/(app)/orders/(list)/loading.tsx>):
  - Redesigned header with sync status badge, last sync time, sync failure warnings, total count, and `RefreshButton`.
  - Wired `OrdersSummaryCards`, `OrdersFilters`, enriched `OrdersTable`, and `returnTo` navigation.
- [page.tsx](<file:///Users/khushaldhanani/Desktop/AmazonXBaj/apps/web/src/app/(app)/orders/[orderId]/page.tsx>):
  - Preserved filtered `/orders?...` URL on the `Orders` back link via `safeOrdersReturnTo`.
- Test updates:
  - [order-queries.test.ts](file:///Users/khushaldhanani/Desktop/AmazonXBaj/packages/db/src/__tests__/order-queries.test.ts), [orders-query.test.ts](file:///Users/khushaldhanani/Desktop/AmazonXBaj/apps/web/src/__tests__/orders-query.test.ts), [orders.e2e.ts](file:///Users/khushaldhanani/Desktop/AmazonXBaj/apps/web/e2e/orders.e2e.ts), [orders-list.e2e.ts](file:///Users/khushaldhanani/Desktop/AmazonXBaj/apps/web/e2e/orders-list.e2e.ts).

---

## 2. API Changes

- **Added:** `GET /api/orders/export` ([route.ts](file:///Users/khushaldhanani/Desktop/AmazonXBaj/apps/web/src/app/api/orders/export/route.ts))
  - Requires authenticated session (`401` if missing) and resolves active seller account (`403` if missing).
  - Accepts the same filter & sort query parameters as `/orders` and streams CSV up to `MAX_EXPORT_ROWS = 10_000`.
- **Preserved:** All existing `/orders`, `/orders/[orderId]`, and `/api/*` routes and query parameter contracts (`from`, `to`, `marketplace`, `status`, `channel`, `q`, `sort`, `dir`, `page`, `size`, `after`, `before`) remain backward-compatible.

---

## 3. Verification & Test Results

All checks below ran after the final code edit:

- **Lint (`pnpm lint`):** Passed across all 6 workspace packages.
- **Typecheck (`pnpm typecheck`):** Passed across all 6 workspace packages.
- **Formatting (`pnpm format:check`):** Passed.
- **Web Unit & Route Integration Tests (`pnpm --filter @amazonxbaj/web test`):**
  - 31 test files, **144 passed**, 0 skipped (including `orders-query.test.ts`, `orders-labels.test.ts`, `shipment-intelligence.test.ts`, `orders-export-route.test.ts`).
- **Database Integration Tests (`pnpm --filter @amazonxbaj/db test -- src/__tests__/order-queries.test.ts`):**
  - 19 test files, **117 passed**, 0 skipped (including `getOrderSummaryCounts`, `needs_attention` filtering, title/tracking search, `listOrderChannels`, `listOrderPrograms`).
- **Production Build (`pnpm --filter @amazonxbaj/web build`):**
  - `next build` compiled and generated all 19 routes cleanly.
- **Playwright E2E & Regression Suites:**
  - Ran `orders.e2e.ts`, `orders-list.e2e.ts`, `order-detail.e2e.ts`, `finance.e2e.ts`, `navigation.e2e.ts`, `mobile.e2e.ts`, `keyboard.e2e.ts`: **53 passed**, 0 failed (covers desktop, 1440px, 1024px, 768px, 375px, and 360px mobile viewports, keyboard navigation, sorting, pagination, column visibility, search, and filters).
- **Docker Container & Live Smoke Check:**
  - `docker compose up -d --build web`: `amazonxbaj-web-1` rebuilt and started.
  - `curl -sf http://127.0.0.1:3001/api/health` -> `{"status":"ok"}`.
  - `curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3001/orders` -> `307` (unauthenticated redirect to `/login`).

---

## 4. Known Issues & Limitations

- **Product thumbnails:** Neither `order_items`, `listing_items`, nor `catalog_items` in `packages/db/src/schema.ts` stores product image URLs, so product thumbnails are not rendered (no placeholder/fake images are fabricated).
- **External carrier tracking URLs:** `order_packages` stores `trackingNumber` and `carrier` without a verified external tracking URL, so tracking actions provide copy-to-clipboard and navigation to the order's shipment detail view.
- **Unrelated E2E suite:** `e2e/finance-summary.e2e.ts` (tested during the initial regression pass) had 2 pre-existing Playwright strict-mode locator failures (`getByText('Net proceeds')` and `getByText('Total account balance')` matching multiple elements on `/finance-summary`); `/finance-summary` was not modified in this task.
