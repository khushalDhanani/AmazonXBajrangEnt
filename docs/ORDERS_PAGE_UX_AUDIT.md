# Orders Page Architecture & UX Audit (`docs/ORDERS_PAGE_UX_AUDIT.md`)

**Target URL:** `http://127.0.0.1:3001/orders`  
**Audit Date:** 2026-12-10  
**Scope:** Complete inspection of the project technology stack, `/orders` route, database queries, API surface, filter/pagination/sorting behavior, column customization, sync/refresh logic, UX evaluation, and proposed redesign plan. **No application code was modified in this phase.**

---

## 1. Verified Technology Stack

Inspected directly from `package.json`, `apps/web/package.json`, `apps/web/src/app/globals.css`, and `packages/db/src/schema.ts`:

- **Frontend Framework:** Next.js `^16.4.6` (App Router, React `^19.3.1`, React Server Components + `"use client"` interactive islands)
- **Backend / API Architecture:** Next.js App Router Server Components reading PostgreSQL directly via `@amazonxbaj/db`, plus Next.js Route Handlers under `apps/web/src/app/api/*` for auth, health, session switching, SKU costs, and order cost treatment. Background Amazon SP-API synchronization runs in a separate worker process (`apps/worker`) using `@amazonxbaj/spapi` (`Orders v2026-01-01`, `Finances v2024-06-19`, `Reports v2021-06-30`). There is no separate Express backend.
- **Programming Language:** TypeScript `^5.9.3` (strict)
- **Package Manager:** `pnpm@12.23.0` monorepo (`pnpm-workspace.yaml`)
- **UI Component Library:** `shadcn` (`4.23.1`) built on `radix-ui` (`1.8.1`), `lucide-react` (`1.81.0`) icons, `class-variance-authority` (`0.7.1`), `sonner` (`2.0.8`)
- **CSS / Styling System:** Tailwind CSS `^4.3.5` (`@tailwindcss/postcss`, `tw-animate-css`, semantic design tokens in `apps/web/src/app/globals.css`)
- **Routing Solution:** Next.js App Router (`apps/web/src/app/(app)/orders/(list)/page.tsx`)
- **Database:** PostgreSQL (Drizzle ORM in `packages/db`)
- **Testing:** Vitest `5.1.2` (unit tests) + Playwright `1.65.1` (E2E tests)

---

## 2. Existing Architecture & Component Hierarchy

### Route & Files

- **Route:** `/orders` -> `apps/web/src/app/(app)/orders/(list)/page.tsx`
- **Loading Boundary:** `apps/web/src/app/(app)/orders/(list)/loading.tsx` (renders 2 `Skeleton` lines + `<TableSkeleton label="Loading page…" />`)
- **Error Boundary:** Shared `apps/web/src/app/(app)/error.tsx`
- **URL State & Query Parser:** `apps/web/src/lib/orders-query.ts`
- **Table Client Component:** `apps/web/src/components/orders-table.tsx`
- **Supporting Components:**
  - `apps/web/src/components/page-header.tsx`
  - `apps/web/src/components/refresh-button.tsx`
  - `apps/web/src/components/page-size-select.tsx`
  - `apps/web/src/components/status-badge.tsx`
  - `apps/web/src/components/empty-state.tsx`
  - `apps/web/src/components/ui/*` (`button`, `input`, `select`, `table`, `badge`, `dropdown-menu`, `skeleton`)

### Current Component Tree

```text
OrdersPage (Server Component, dynamic via `await connection()`)
├── PageHeader
│   ├── title: "Orders"
│   ├── description: <ul> of syncStatus (lastSuccessAt, lastError) + syncFailures (quarantined/retrying)
│   └── actions:
│       ├── Total pill ("Orders: {list.total}")
│       └── RefreshButton (Client: `router.refresh()`)
├── OrderFilters (<form method="get" action="/orders" role="search">)
│   ├── Search input (`name="q"`, placeholder "Search order ID, SKU or ASIN")
│   ├── Purchased from (`name="from"`, type="date")
│   ├── Purchased to (`name="to"`, type="date")
│   ├── FilterSelect (`name="marketplace"`, raw marketplace IDs)
│   ├── FilterSelect (`name="status"`, ORDER_STATUSES + DERIVED_ORDER_STATUSES)
│   ├── FilterSelect (`name="channel"`, FULFILLED_BY_OPTIONS: "MERCHANT" | "AMAZON")
│   ├── Hidden inputs (`sort`, `dir`, `size`)
│   └── Apply (submit) + Clear filters (Link)
└── Conditional Body:
    ├── EmptyState ("No orders synced yet")
    ├── EmptyState ("No orders match these filters")
    ├── EmptyState ("No orders on this page")
    └── <section aria-label="Orders">
        ├── OrdersTable (Client: column visibility dropdown + sticky-header Table)
        └── Pagination (<nav aria-label="Orders pages">)
            ├── Range summary ("Showing X–Y of Z orders")
            ├── PageSizeSelect (Client: 10 / 25 / 50 / 100)
            └── Previous / Next Links (keyset cursor + page number)
```

---

## 3. Existing API & Database Structure

### API Endpoints

- **Orders List:** There is **no** `/api/orders` REST endpoint. `OrdersPage` is a Server Component that authenticates via `requirePageSession()` + `resolveActiveSellerAccount()` and queries PostgreSQL directly.
- **Related Order APIs:** Only `POST /api/order-cost-treatment` exists in `apps/web/src/app/api/order-cost-treatment/route.ts` (for return cost treatment on order detail).

### Database Queries (`packages/db/src/order-queries.ts`)

- `listOrders(db, query)`:
  - Scoped strictly by `orders.sellerAccountId`.
  - Joins `orderItems` (`LEFT JOIN`) and aggregates:
    - `lineItemCount`: `count(orderItems.id)`
    - `unitsOrdered`: `sum(orderItems.quantityOrdered)`
    - `trackingNumbers`: correlated subquery `array_agg(distinct orderPackages.trackingNumber)`
  - **Missing from `OrderListRow`:** `orderItems.title`, `orderItems.sku`, `orderItems.asin`, `orderPackages.carrier`, `orders.shipByLatest`, `orders.deliverByLatest`.
  - Executes two queries in parallel: paged rows (`limit + 1` to detect `hasMore`) and `count()` for `total`.
- `listOrderMarketplaces(db, sellerAccountId)`: returns distinct non-null `orders.marketplaceId` strings.
- `listOrdersSyncStatus(db, sellerAccountId)`: returns `lastSuccessAt` and `lastError` from `sync_state` (`stream = 'orders'`).
- `countOrderSyncFailures(db, sellerAccountId)`: returns `{ quarantined, retrying }` from `order_sync_failures`.

---

## 4. Current Functionality Inspection

1. **Pagination & Sorting (`orders-query.ts`, `order-queries.ts`):**
   - Keyset cursor pagination (`after` / `before` base64url JSON tokens encoding `{ s, d, v, id }`) with `offset` fallback for direct `?page=` links.
   - `InvalidOrderCursorError` is caught in `loadOrdersListSafe` and falls back to page 1.
   - Page sizes: `10, 25, 50, 100` (default `50`).
   - Sortable columns: `orderId` (`amazonOrderId`), `purchaseDate` (`createdTime`), `status` (`fulfillmentStatus`), `total` (`grandTotal`), `lastUpdated` (`lastUpdatedTime`). Default: `createdTime desc`.
   - Note: `Pagination` checks `hasNext = Boolean(nextCursor) && state.page * state.size < total`.
2. **Search (`q`):**
   - Case-insensitive `ILIKE %...%` substring match (with `%`, `_`, `\` escaped) against `orders.amazonOrderId`, `orders.sellerOrderId`, and an `EXISTS` subquery on `order_items.sku` and `order_items.asin`. Truncated to 100 chars.
   - Requires clicking **Apply** or pressing Enter (plain GET form).
3. **Date Filters (`from`, `to`):**
   - HTML `<input type="date">` (`YYYY-MM-DD`), converted to `Asia/Kolkata` day boundaries via `istDayStart`. `to` is exclusive upper bound (`+ 24h`).
   - No quick date presets (e.g., Today, Last 7 days, Last 30 days, This month).
4. **Marketplace & Status Filters:**
   - Marketplace: dropdown of distinct `marketplaceId` strings (`A21TJRUUN4KGV` shown raw, even though `apps/web/src/server/marketplace.ts` already provides `marketplaceDisplayName()`).
   - Status: `ORDER_STATUSES` + `DERIVED_ORDER_STATUSES` (`RETURNED`, `PARTIALLY_RETURNED`, `DELIVERED`), rendered with human labels via `getStatusPresentation("order", status).label`. Filters on `orders.displayStatus`.
5. **Channel Filter:**
   - `FULFILLED_BY_OPTIONS = ["MERCHANT", "AMAZON"]`, rendered as raw `"MERCHANT"` and `"AMAZON"` strings in both the dropdown and table cells.
6. **Column Customization (`orders-table.tsx`):**
   - `DropdownMenu` with checkboxes for all 9 non-ID columns (`Order ID` is always visible).
   - Persisted in `localStorage` under `amazonxbaj.orders.hiddenColumns` using `useSyncExternalStore` + `storage` and `amazonxbaj:hidden-columns` events (avoids hydration mismatch).
7. **Sync & Refresh:**
   - `PageHeader` shows last successful sync timestamp (in IST) and sync failure counts (`quarantined`, `retrying`).
   - `RefreshButton` triggers `router.refresh()`, re-reading PostgreSQL without calling Amazon SP-API.

---

## 5. UX Audit & Findings

### Key Observations Confirmed

1. **Marketplace identifiers appear technical rather than human-readable:**
   - `page.tsx:71` passes `formatText(order.marketplaceId)` (e.g., `A21TJRUUN4KGV`) and `page.tsx:189` renders raw IDs in the Marketplace `<Select>`.
   - `apps/web/src/server/marketplace.ts` (`marketplaceDisplayName`) already exists and is used on `/orders/[orderId]`, but is unused on `/orders`.
2. **Program names are displayed as technical badges:**
   - `orders-table.tsx:136-140` renders raw `order.programs` strings (e.g., `EASY_SHIP`, `PRIME`, `COD`) inside `<Badge variant="outline">`.
3. **Product names are missing from the main listing:**
   - `OrderListRow` in `packages/db/src/order-queries.ts` does not select item titles, SKUs, or ASINs. Sellers scanning the table cannot see _what_ was ordered without opening every order detail page.
4. **Item quantity alone provides insufficient product context:**
   - `page.tsx:72` shows only a single integer (`unitsOrdered`), with no product title, SKU, or multi-item indicator (`+N more`).
5. **Tracking numbers are not presented as actionable links:**
   - `page.tsx:75-76` joins `trackingNumbers` as a plain comma-separated monospace string with no copy button, carrier context, or link to the order's shipment section (`/orders/[id]#shipment` or copy-to-clipboard).
6. **Last updated information competes with more important order information:**
   - `lastUpdated` is shown as a full default column alongside `purchaseDate`, adding horizontal clutter and competing for attention with order ID, products, status, and total.
7. **No operational summary or attention queue is visible:**
   - Above the table, there is only a plain `Orders: {total}` pill and sync timestamp text. Sellers have no at-a-glance operational KPIs or quick-filter pills for orders needing attention (e.g., Unshipped / Pending dispatch, Returns / Partially returned, Total orders in view, or Sync issues).
8. **There is no visible bulk-selection workflow:**
   - `OrdersTable` has no row checkboxes, select-all header, or contextual bulk action bar (e.g., bulk CSV export of selected orders, or copying selected Order IDs).

### Additional UX & Technical Evaluation

- **Page Hierarchy & Density:** The `PageHeader` description mixes sync diagnostics with page title; the filter bar has 6 inputs + Apply button in one wrapping row (`flex-wrap`), which can wrap awkwardly on tablet/laptop widths.
- **Filter Usability:** Submitting `<form method="get">` requires clicking **Apply** for `<Select>` changes (unlike `PageSizeSelect`, which navigates immediately). No quick date range presets exist.
- **Channel Readability:** `"MERCHANT"` and `"AMAZON"` are raw API enum values; on `/orders/[orderId]`, `OrderHeader` already formats them as `"Seller (MERCHANT)"` / `"Amazon (FBA)"` (or concise `"Seller (MFN)"` / `"Amazon (FBA)"`).
- **Table Readability & Responsive Behavior:** 10 columns cause horizontal scrolling even on standard desktop screens; mobile users get a horizontally scrolled table rather than a responsive summary or streamlined default columns.
- **Accessibility:** Keyboard navigation, `aria-sort`, `<label htmlFor>`, `role="search"`, and `h-touch` targets are well-implemented and must be preserved.

---

## 6. Proposed Information Architecture & Redesign Plan

### 1. Header & Operational Attention Strip

- **Header:** Keep title `"Orders"`, concise sync status badge/line (highlighting errors/quarantined orders clearly), `RefreshButton`, and an **Export CSV** action (for filtered/selected orders).
- **Operational Summary / Quick-Filter Strip:** Compact KPI/attention cards or quick-filter chips derived from the seller's synced orders (e.g., **All orders**, **Unshipped** [action needed], **In transit / Shipped**, **Delivered**, **Returns**), clicking which filters `/orders?status=...` immediately.

### 2. Streamlined Filter Bar

- **Primary row:** Search (`Order ID, SKU, ASIN, or product title`), Quick Date Presets (`All time`, `Today`, `Last 7 days`, `Last 30 days`, `Custom`) + From/To date inputs, Status, Channel (`Seller (MFN)` / `Amazon (FBA)`), Marketplace (`Amazon.in` via `marketplaceDisplayName`), Apply & Clear filters.

### 3. Enhanced Orders Table & Bulk Selection

- **Row Selection:** Checkbox column + sticky/contextual bulk action bar when ≥ 1 order is selected (`X selected`, **Export selected CSV**, **Copy Order IDs**, **Clear selection**).
- **Columns (Default Visible vs. Optional):**
  - **Order ID & Date:** Order ID link (with quick copy button) + Purchase date (IST) stacked or cleanly paired, or separate columns with concise formatting.
  - **Product / Items:** Primary item title (truncated with tooltip/wrap), SKU/ASIN caption, and `+N more items` / total units badge.
  - **Status:** `StatusBadge` (with clear operational tone).
  - **Fulfilment / Channel:** Human-readable (`Seller (MFN)` / `Amazon (FBA)`) + friendly program badges (e.g., `Prime`, `Easy Ship`, `COD` instead of raw uppercase enum strings).
  - **Tracking:** Actionable tracking chip(s) with copy-to-clipboard button and link to `/orders/[id]` shipment details (plus carrier name when available).
  - **Order Total:** Right-aligned INR (`tabular-nums`).
  - **Marketplace & Last Updated:** Human-readable marketplace (`Amazon.in`); `Last updated` kept available in the `Columns` menu (or hidden by default to reduce horizontal noise, while preserving sortability).

---

## 7. Proposed Component Structure

- `apps/web/src/app/(app)/orders/(list)/page.tsx` — Server Component: fetches `listOrders`, `getOrderOperationalCounts` (new read-only aggregate query), `listOrdersSyncStatus`, `listOrderMarketplaces`, `countOrderSyncFailures`.
- `apps/web/src/components/orders/orders-summary-strip.tsx` — Operational summary cards / quick-filter links.
- `apps/web/src/components/orders/orders-filters.tsx` — Filter bar with quick date presets, human-readable marketplace/channel labels, and search.
- `apps/web/src/components/orders/orders-table.tsx` (replacing/refactoring `orders-table.tsx`) — Table with bulk selection checkboxes, bulk action bar, product summary cell, human-readable marketplace/channel/program labels, copyable/linked tracking, and column visibility persistence.
- `apps/web/src/components/orders/orders-labels.ts` — Pure helpers for human-readable channel, program, and date preset formatting.
- `apps/web/src/components/orders/orders-csv.ts` — Exact `BigInt` paise-safe CSV export helper for selected or current-page orders.

---

## 8. Files Requiring Modification (Planned for Implementation Phases)

1. `packages/db/src/order-queries.ts` — Extend `OrderListRow` with primary item summary (`title`, `sku`, `asin`), package carrier info, optional product title search, and add `getOrderOperationalCounts(db, sellerAccountId)` for the summary strip.
2. `apps/web/src/lib/orders-query.ts` — Support any new preset/filter helpers if needed while preserving all existing URL parameters (`from`, `to`, `marketplace`, `status`, `channel`, `q`, `sort`, `dir`, `page`, `size`, `after`, `before`).
3. `apps/web/src/app/(app)/orders/(list)/page.tsx` — Wire `marketplaceDisplayName`, operational summary counts, enriched `OrdersTableRow`, and updated filter options.
4. `apps/web/src/components/orders-table.tsx` (and new `apps/web/src/components/orders/*` modules) — Implement the redesigned table, bulk selection, product context cell, actionable tracking, and friendly labels.
5. Tests:
   - Unit tests in `apps/web/src/__tests__/` for label helpers, CSV export, and query parsing.
   - DB tests in `packages/db/src/__tests__/order-queries.test.ts` for enriched `OrderListRow` and operational counts.
   - E2E tests in `apps/web/e2e/orders-list.e2e.ts` updated for human-readable labels, product context, and bulk selection.
