# SKU Costs Architecture & UX Audit (`docs/SKU_COSTS_UX_AUDIT.md`)

**Target URL:** `http://127.0.0.1:3001/sku-costs`  
**Audit Date:** 2026-12-10  
**Scope:** Complete inspection of the technology stack, `/sku-costs` route and components, Listings/Catalog SP-API integration, Orders/Finances SKU discovery merge logic, COGS/packing/GST storage, effective-dated cost history, bulk edit, CSV import, order profitability integration, current UX issues, and proposed architecture. **No application code was modified in this phase.**

---

## 1. Verified Technology Stack

Inspected directly from `package.json`, `apps/web/package.json`, `packages/db/package.json`, `packages/spapi/package.json`, and `apps/web/src/app/globals.css`:

- **Monorepo & Runtime:** `pnpm@12.23.0` workspace (`apps/web`, `apps/worker`, `packages/db`, `packages/spapi`, `packages/shared`), Node.js `>=20`, TypeScript `^5.9.3` (strict).
- **Frontend & Full-Stack Framework:** Next.js `^16.4.6` (App Router) with React `^19.3.1` (Server Components + `"use client"` interactive components). There is no Angular or separate Express backend.
- **UI & Styling:** Tailwind CSS `^4.3.5` (`@tailwindcss/postcss`, `tw-animate-css`, semantic tokens in `apps/web/src/app/globals.css`), `shadcn` (`4.23.1`) on `radix-ui` (`1.8.1`), `lucide-react` (`1.81.0`), `sonner` (`2.0.8`) toasts.
- **Validation:** `zod` (`^4.6.7`) in API routes and SP-API schemas.
- **Database & Money Precision:** PostgreSQL with Drizzle ORM (`drizzle-orm@0.45.4`, `pg@8.23.1`) in `packages/db`. Monetary amounts are stored as `bigint` integer paise (`cogs_minor`, `packaging_minor`) and GST rates as `integer` basis points (`gst_rate_bp`, where `1800 = 18%`). No floating-point arithmetic is used on money.
- **Background Worker & SP-API:** `apps/worker` runs scheduled/manual sync jobs using `@amazonxbaj/spapi` (`Listings Items v2021-08-01`, `Catalog Items v2022-04-01`, `Orders v2026-01-01`, `Finances v2024-06-19`, `Reports v2021-06-30`).
- **Testing:** Vitest `5.1.2` (unit/integration tests) and Playwright `1.65.1` (E2E tests).

---

## 2. Current Architecture & Component Hierarchy

### Route & Files

- **Page Route:** `apps/web/src/app/(app)/sku-costs/page.tsx` (`SkuCostsPage`, dynamic Server Component via `await connection()`).
- **Loading Boundary:** `apps/web/src/app/(app)/sku-costs/loading.tsx` (2 `Skeleton` lines + `TableSkeleton`).
- **Error Boundary:** Shared `apps/web/src/app/(app)/error.tsx`.
- **Client Table & Bulk/CSV UI:** `apps/web/src/components/sku-costs-table.tsx` (`SkuCostsTable`, `postSkuCost`).
- **CSV & Input Helpers:**
  - `apps/web/src/lib/sku-cost-csv.ts` (`parseSkuCostCsv`, `validateBulkRow`, `parseEffectiveDate`, `SKU_COST_CSV_COLUMNS`).
  - `apps/web/src/lib/inr-input.ts` (`parseInrInput`, `formatPaiseInput`, `parseGstRateInput`, `formatGstRateInput`).
- **API Route Handlers:**
  - `apps/web/src/app/api/sku-costs/route.ts` (`POST /api/sku-costs`).
  - `apps/web/src/app/api/sku-costs/bulk/route.ts` (`POST /api/sku-costs/bulk`).
- **Database Layer:** `packages/db/src/sku-costs.ts` (`listSkuCatalog`, `upsertSkuCost`, `bulkUpsertSkuCosts`, `getSkuCostMapForAccount`), `packages/db/src/listings.ts` (`saveListingItems`, `saveCatalogItem`, `listAsinsMissingCatalog`), `packages/db/src/finance-summary.ts` (`costVersionsAt`, `computeOrderProfit`, `getOrderFinanceDetail`).
- **Cross-Page Consumer:** `apps/web/src/components/order-detail/item-cost-form.tsx` imports `postSkuCost` and `SavedSkuCost` from `sku-costs-table.tsx` to allow editing a SKU's cost (with optional `effectiveFrom` date) directly from `/orders/[orderId]`.

### Current Component Tree

```text
SkuCostsPage (Server Component)
├── PageHeader
│   ├── title: "SKU Costs"
│   ├── description: <ul> explaining sources + per-account listings sync status (lastSuccessAt, lastError)
│   └── actions: <RefreshButton />
└── SkuCostsTable ("use client", receives ALL rows as props)
    ├── EmptyState ("No SKUs synced yet") — when rows.length === 0
    ├── Card ("Bulk edit and CSV import") — always expanded at top
    │   ├── Inputs: COGS (₹), Packing (₹), GST %, GST mode, Effective from (date)
    │   ├── Button: "Apply to {selected.size} selected"
    │   ├── File input: "Import CSV" (accept=".csv,text/csv")
    │   └── Error list (role="alert")
    ├── Search & Filter bar (role="search")
    │   ├── Input: Search ("SKU, ASIN or title") — local state
    │   ├── Select: Show ("All SKUs" | "Cost not set") — local state
    │   └── Count text: "{visible.length} of {rows.length} SKUs"
    └── Table (all visible rows rendered in one scrollable container)
        └── Per row:
            ├── Checkbox (selection)
            ├── SKU + sources ("Listings API · Orders API · Finances API") + integrity flags
            ├── ASIN (or "Not available")
            ├── Title (Catalog) + titleReason if null
            ├── Listing status (or "Not available")
            ├── Inline <Input> COGS (₹)
            ├── Inline <Input> Packing (₹)
            ├── Inline <Input> GST %
            ├── Inline <select> GST mode
            └── Save <Button> + updatedAtLabel ("Saved ..." / "Never saved") + row error
```

---

## 3. API Endpoints & Response Structures

### Listing / Read Path

There is **no** `GET /api/sku-costs` endpoint. `SkuCostsPage` authenticates via `requirePageSession()` and `resolveActiveSellerAccount(db, session)`, then calls `listSkuCatalog(db, activeAccount.id)` directly on the server and passes `SkuCostRowView[]` to `SkuCostsTable`.

### `POST /api/sku-costs` (`apps/web/src/app/api/sku-costs/route.ts`)

- **Guards:** `rejectUnsafeJsonWrite(request)`, `requireApiSession()`, `parseJsonBody(request, bodySchema)`, `resolveApiSellerAccount(db, session, body.sellerAccountId)`.
- **Request Body:**
  ```json
  {
    "sku": "string (1..128 chars, trimmed)",
    "cogs": "string | null | undefined",
    "packaging": "string | null | undefined",
    "gstRate": "string | null | undefined",
    "gstMode": "\"inclusive\" | \"exclusive\" | null | undefined",
    "effectiveFrom": "YYYY-MM-DD (optional; Asia/Kolkata day start, <= now)",
    "sellerAccountId": "unknown (optional)"
  }
  ```
  - Absent `gstRate` / `gstMode` preserves existing saved values; `null` or `""` clears the field.
  - Calls `upsertSkuCost(db, ..., { requireAmazonSku: true })`, rejecting SKUs not seen in `listing_items`, `order_items`, or `fin_breakdown_lines`.
- **Success Response (`200`):**
  ```json
  {
    "ok": true,
    "sellerAccountId": "uuid",
    "sku": "string",
    "cogsMinor": "string | null",
    "packagingMinor": "string | null",
    "gstRateBp": "number | null",
    "gstMode": "\"inclusive\" | \"exclusive\" | null",
    "currency": "INR",
    "updatedAt": "ISO-8601 string"
  }
  ```
- **Error Responses:** `401` (unauthenticated), `400` (validation error or `SkuCostInputError`), `500` (unexpected server error).

### `POST /api/sku-costs/bulk` (`apps/web/src/app/api/sku-costs/bulk/route.ts`)

- **Guards:** Same auth/CSRF/session guards.
- **Request Body:**
  ```json
  {
    "sellerAccountId": "unknown (optional)",
    "rows": [
      {
        "sku": "string (min 1)",
        "cogs": "string (optional)",
        "packing": "string (optional)",
        "gstRate": "string (optional)",
        "gstMode": "string (optional)",
        "effectiveFrom": "string (optional)"
      }
    ]
  }
  ```
  - Enforces `1 <= rows.length <= 2000`.
  - Validates every row with `validateBulkRow`: blank/absent fields are omitted (left unchanged, never treated as zero); a row with no values to save is rejected.
  - If any row fails validation, returns `400 { error: "Invalid rows; nothing was saved", errors: string[] }` before touching the DB.
  - Calls `bulkUpsertSkuCosts(db, account.sellerAccountId, rows)` inside a single DB transaction: rejects duplicate SKUs and any SKU not found in `listKnownSkus(tx, sellerAccountId)` (atomic all-or-nothing).
- **Success Response (`200`):** `{ "ok": true, "saved": number }`.
- **Error Responses:** `400 { error: "${error.message}; nothing was saved" }` on `SkuCostInputError`, `401`, `500`.

---

## 4. Data Models & SKU Discovery Merge Logic

### Database Tables (`packages/db/src/schema.ts`)

1. **`sku_costs`** (current active cost per `(seller_account_id, sku)`):
   - `id` (uuid PK), `seller_account_id` (uuid FK), `sku` (text), `cogs_minor` (bigint, nullable), `packaging_minor` (bigint, nullable), `gst_rate_bp` (integer, nullable, `0..10000`), `gst_mode` (text, nullable, `'inclusive' | 'exclusive'`), `currency` (char(3), `'INR'`), `created_at`, `updated_at`.
   - Unique constraint: `sku_costs_seller_sku_uidx (seller_account_id, sku)`.
2. **`sku_cost_versions`** (effective-dated history):
   - `id` (uuid PK), `seller_account_id` (uuid FK), `sku` (text), `cogs_minor` (bigint, nullable), `packaging_minor` (bigint, nullable), `gst_rate_bp` (integer, nullable), `gst_mode` (text, nullable), `currency` (char(3)), `effective_from` (timestamptz, not null), `created_at` (timestamptz, not null).
   - Index: `sku_cost_versions_seller_sku_effective_idx (seller_account_id, sku, effective_from)`.
3. **`listing_items`** (Listings Items API `v2021-08-01` `searchListingsItems` with `includedData=summaries`):
   - Unique on `(seller_account_id, marketplace_id, sku)`. Stores `asin`, `item_name`, `statuses` (`jsonb string[]`, e.g. `BUYABLE`, `DISCOVERABLE`), `product_type`, `condition_type`, `listing_created_at`, `listing_updated_at`, `last_seen_at`.
4. **`catalog_items`** (Catalog Items API `v2022-04-01` `getCatalogItem` with `includedData=summaries`):
   - Unique on `(marketplace_id, asin)`. Stores `item_name`, `fetch_status` (`'ok' | 'not_found' | 'error'`), `fetch_error`, `fetched_at`.
5. **Discovery Tables:** `order_items (seller_account_id, sku, asin)` and `fin_breakdown_lines (seller_account_id, sku, asin)`.

### How Sources Are Merged (`listSkuCatalog` in `packages/db/src/sku-costs.ts`)

1. Queries in parallel: `seller_accounts` + `sync_state` (`stream = 'listings'`), `listing_items`, distinct `(sku, asin)` from `order_items`, distinct `(sku, asin)` from `fin_breakdown_lines`, `sku_costs`, and `catalog_items`.
2. Builds a unified map keyed by `${sellerAccountId}\0${sku}`:
   - Attaches `listing` (`inLatestResults = syncedFrom !== null && listing.lastSeenAt >= syncedFrom`).
   - Marks `inOrders = true` / `inFinances = true`.
   - Collects all distinct non-null ASINs into `row.asins`.
   - Attaches saved cost fields (`cogsMinor`, `packagingMinor`, `gstRateBp`, `gstMode`, `updatedAt`). Discovered SKUs without a `sku_costs` row keep all cost fields `null`.
3. Resolves ASIN, Title, and Integrity Flags per SKU:
   - `row.asin` is set **only** when `row.asins.length === 1`; if multiple sources disagree, `row.asin` is `null` and a red flag `"ASIN differs between Amazon sources: ..."` is added.
   - `row.title` comes from `catalog_items.itemName` for `row.asin`; when `null`, `row.titleReason` explains why (no ASIN, ASIN mismatch, not fetched yet, 404, error, or no `itemName`).
   - Additional flags:
     - `"Not found in any Amazon data (cost record only)"` if only in `sku_costs`.
     - `"Listings not synced yet"` if `syncedFrom === null`.
     - `"Not in latest listing results"` if `syncedFrom !== null && !row.listing?.inLatestResults`.
4. Returns rows sorted lexicographically by `sku`.

---

## 5. Effective-Date Behavior & Order Profitability Integration

### Saving Cost Versions (`upsertSkuCost` in `packages/db/src/sku-costs.ts`)

- **Today or no `effectiveFrom`:**
  - Any `effectiveFrom >= todayStart` (IST `00:00:00`) is treated as "from now" (`now = new Date()`) so it does not lose to an earlier save on the same day.
  - Upserts `sku_costs` (`updatedAt = now`) and inserts a `sku_cost_versions` row with `effectiveFrom = now` containing the full saved state.
- **Backdated `effectiveFrom < todayStart`:**
  - Queries all `sku_cost_versions` for `(accountId, sku)` ordered by `(effectiveFrom ASC, createdAt ASC)`.
  - Calls `costVersionsAt(versions, effectiveFrom)` to inherit any omitted fields from the version that was in force at `effectiveFrom`.
  - Inserts the new `sku_cost_versions` row at `effectiveFrom`.
  - **Historical preservation:** If any version exists with `v.effectiveFrom > effectiveFrom`, `sku_costs` (today's active cost) is **not** overwritten. Only when no later version exists does `sku_costs` update to match.

### Selecting Costs for Orders (`getOrderFinanceDetail` & `costVersionsAt` in `packages/db/src/finance-summary.ts`)

- `getOrderFinanceDetail` fetches `sku_cost_versions` for the order's SKUs ordered by `(effectiveFrom ASC, createdAt ASC)` and resolves `costVersionsAt(versionRows, orders.createdTime)`.
- `costVersionsAt` picks the latest version with `effectiveFrom <= purchasedAt`; if an order was purchased **before** the SKU's first version, it falls back to that first version.

### Order Profit Calculation (`computeOrderProfit` in `packages/db/src/finance-summary.ts`)

For each SKU on an order, `charged = keptUnits + returnedUnitsMarkedLost` (returned units marked `"recovered"` are excluded):

- `cogsMinor = charged * usableCost.cogsMinor`
- `packingMinor = charged * usableCost.packagingMinor`
- **Purchase GST:**
  - `exclusive`: `gstMinor = roundHalfUp((cogsMinor + packingMinor) * gstRateBp, 10000n)` (added to cost).
  - `inclusive`: `gstMinor = 0n`, `gstIncludedMinor = roundHalfUp((cogsMinor + packingMinor) * gstRateBp, 10000n + gstRateBp)` (extracted for input credit).
- **Net GST Payable:** `outputTaxMinor + feeTaxMinor - (gstIncludedMinor ?? gstMinor)`.
- **Net Profit:** `amazonNetMinor - cogsMinor - packingMinor - gstMinor - netGstPayableMinor - tcsMinor`.
- If any of `cogsMinor`, `packagingMinor`, `gstRateBp`, or `gstMode` is `null`, `profitMinor` is `null` with an explicit reason (`cogs_not_set`, `packing_not_set`, `gst_rate_not_set`, `gst_mode_not_set`).

---

## 6. Current UX Problems

1. **No Catalog Health / Coverage KPIs:** Sellers cannot see at a glance how many SKUs are missing costs (blocking profit calculations), how many have integrity flags, or how many are active/buyable.
2. **Always-Expanded Bulk & CSV Card:** The "Bulk edit and CSV import" card occupies significant vertical space above the fold even when the user only wants to search or edit a single SKU.
3. **Cramped Inline Editing Without Dirty State or Landed Cost Preview:**
   - Every row renders 4 live form controls + a `Save` button, causing horizontal crowding and visual noise.
   - No visual indicator for unsaved/dirty row edits.
   - No live unit landed-cost preview (e.g., `COGS + Packing + GST` in exclusive vs. inclusive mode).
4. **No Effective-Date Picker or Version History on `/sku-costs`:**
   - Individual row saves on `/sku-costs` cannot specify `effectiveFrom` (unlike `ItemCostForm` on `/orders/[orderId]` and Bulk Edit).
   - There is **no UI anywhere** to inspect `sku_cost_versions` (past/scheduled price changes per SKU).
5. **Missing CSV Export & Template Download:** CSV Import exists, but sellers cannot export their current SKU catalog & costs to CSV (unlike `/orders` which has `/api/orders/export`) or download a valid header template.
6. **No Pagination & Client-Only Filter State:**
   - `listSkuCatalog` sends every SKU to the client and renders all matching rows in one DOM table, which will degrade performance on large catalogs.
   - Search (`q`) and filter (`onlyNotSet`) live in `useState` rather than URL search params, so refreshing or sharing a link loses filter state.
7. **Limited Filtering & No Sorting:** Cannot filter by source (`Listings API`, `Orders API`, `Finances API`), integrity flags ("Needs attention"), or listing status (`BUYABLE`, `DISCOVERABLE`), and cannot sort by SKU, COGS, or last updated.

---

## 7. Proposed Page Architecture

Follow the same Server Component + URL-driven query pattern used on `/orders` and `/finance`, while preserving existing `POST /api/sku-costs` and `POST /api/sku-costs/bulk` contracts:

1. **Summary KPI Strip (4 `StatCard`s above the toolbar):**
   - **Total SKUs** (across Listings, Orders, Finances)
   - **Costed SKUs** (all 4 fields configured)
   - **Missing Costs** (clickable quick-filter to `status=not_set`)
   - **Integrity Flags** (clickable quick-filter to `flagged=true`, showing ASIN mismatches / unlisted SKUs)
2. **URL-Driven Filter Toolbar + Pagination (`sku-costs-query.ts`):**
   - Search (`q`: SKU, ASIN, or title), Cost status (`all | not_set | complete`), Source (`all | listings | orders | finances`), Flagged (`all | flagged`), Page size (`25 | 50 | 100`) + `page` in URL search params.
   - Server-side or structured pagination so large catalogs stay fast.
3. **Streamlined Toolbar Actions (replacing the always-open Bulk Card):**
   - **Export CSV** button (`GET /api/sku-costs/export` respecting current filters) + **Import CSV** modal/drawer (with downloadable CSV template, client-side `parseSkuCostCsv` preview, and atomic import feedback).
   - **Contextual Bulk Action Bar** that appears cleanly when `selected.size > 0` (with COGS, Packing, GST %, GST mode, Effective from, and "Apply to N selected").
4. **Cleaner Table + Row Detail / Cost History Drawer:**
   - Keep fast inline editing with clear **dirty-row highlighting** and **effective unit cost preview** (`₹/unit` incl./excl. GST), plus a **"History / Backdate"** action per row opening a slide-over `Sheet` showing `sku_cost_versions` timeline and a form with `effectiveFrom` date picker.
   - Preserve `postSkuCost` export and signature in `sku-costs-table.tsx` (or re-export) so `ItemCostForm` on `/orders/[orderId]` continues working seamlessly.

---

## 8. Files Requiring Modification (Future Implementation Phase)

| Area        | File                                                      | Planned Purpose                                                                                        |
| :---------- | :-------------------------------------------------------- | :----------------------------------------------------------------------------------------------------- |
| DB Query    | `packages/db/src/sku-costs.ts`                            | Add `listSkuCostVersions(db, sellerAccountId, sku)` and optional summary counts / pagination helpers   |
| DB Exports  | `packages/db/src/index.ts`                                | Export new cost-history query helper                                                                   |
| URL State   | `apps/web/src/lib/sku-costs-query.ts` _(new)_             | Parse/serialize `/sku-costs` search params (`q`, `costStatus`, `source`, `flagged`, `page`, `size`)    |
| CSV Export  | `apps/web/src/app/api/sku-costs/export/route.ts` _(new)_  | Authenticated `GET` CSV export of current SKU catalog & costs                                          |
| History API | `apps/web/src/app/api/sku-costs/history/route.ts` _(new)_ | Authenticated `GET` endpoint returning `sku_cost_versions` for a given SKU                             |
| Page RSC    | `apps/web/src/app/(app)/sku-costs/page.tsx`               | Read URL search params, render KPI `StatCard`s, filter bar, pagination, and `SkuCostsTable`            |
| Client UI   | `apps/web/src/components/sku-costs-table.tsx`             | Contextual bulk bar, CSV import/export modal, dirty-row state, unit cost preview, cost-history `Sheet` |
| Tests       | `apps/web/src/__tests__/`, `apps/web/e2e/finance.e2e.ts`  | Unit tests for query parser, export route, history route, and updated E2E coverage                     |
