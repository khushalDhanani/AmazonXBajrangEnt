# SKU Costs Redesign & QA Report (`docs/SKU_COSTS_REDESIGN_REPORT.md`)

**Target URL:** `http://127.0.0.1:3001/sku-costs`  
**Date:** 2026-12-10  
**Scope:** Implementation and verification across Phases 2–8 (including visual refinements and QA/regression testing).

---

## 1. Files Changed

| Area              | File                                                                                | Summary of Change                                                                                                                                                                                                                                                           |
| :---------------- | :---------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DB Query          | `packages/db/src/sku-costs.ts`                                                      | Added `listSkuCostVersions(db, sellerAccountId, sku)` ordered by `effectiveFrom DESC, createdAt DESC`                                                                                                                                                                       |
| DB Exports        | `packages/db/src/index.ts`                                                          | Exported `listSkuCostVersions`                                                                                                                                                                                                                                              |
| Page RSC          | `apps/web/src/app/(app)/sku-costs/page.tsx`                                         | Updated header to **SKU Cost Management**, added seller-maintained cost notice, total SKU count badge, last cost update timestamp, and initial URL query params (`filter`, `q`, `page`, `size`); passed `listingStatuses` and `updatedAtIso`                                |
| History API       | `apps/web/src/app/api/sku-costs/history/route.ts`                                   | _(New)_ Authenticated `GET /api/sku-costs/history` endpoint returning `sku_cost_versions` for a SKU                                                                                                                                                                         |
| Status Helper     | `apps/web/src/lib/sku-cost-status.ts`                                               | _(New)_ Mutually exclusive configuration status classification (`Complete`, `Missing COGS`, `Missing packing`, `Missing GST configuration`, `Incomplete`, `Invalid configuration`), overview counts, filter matching, and `formatListingStatus` (`BUYABLE`, `DISCOVERABLE`) |
| API Client        | `apps/web/src/lib/sku-cost-api.ts`                                                  | _(New)_ Extracted `postSkuCost`, `fetchSkuCostHistory`, `resolveCostVersionForDay`, `NETWORK_ERROR`, and types                                                                                                                                                              |
| CSV Helper        | `apps/web/src/lib/sku-cost-csv.ts`                                                  | Added `buildSkuCostCsvTemplate()` and `buildSkuCostCsvExport()`                                                                                                                                                                                                             |
| Edit Sheet        | `apps/web/src/components/sku-cost-edit-sheet.tsx`                                   | _(New)_ `SkuCostEditSheet` drawer with Product Info, Cost Configuration (with `effectiveFrom` date explanation), unsaved-changes badge, Cost History timeline, and Order Date Lookup                                                                                        |
| CSV Import Dialog | `apps/web/src/components/sku-cost-import-dialog.tsx`                                | _(New)_ Guided 7-step `SkuCostImportDialog` (Template download → Upload → Structure validation → SKU/value validation → Preview → Confirm import → Results)                                                                                                                 |
| SKU Costs Table   | `apps/web/src/components/sku-costs-table.tsx`                                       | Redesigned with 5 clickable overview cards, 12 columns, sortable headers, search, cost & listing status filters, column visibility menu (`localStorage`), pagination, contextual bulk edit toolbar with confirmation dialog, and 5-scope CSV export menu                    |
| Order Detail Link | `apps/web/src/components/order-detail/items-costs-table.tsx`                        | Added `View cost history` link (`/sku-costs?q=<sku>`) per SKU item                                                                                                                                                                                                          |
| Unit Tests        | `apps/web/src/__tests__/sku-cost-status.test.ts`                                    | _(New)_ 12 tests for status classification, zero-value handling, mutually exclusive counts, filtering, and listing status labels                                                                                                                                            |
| Unit Tests        | `apps/web/src/__tests__/sku-cost-csv.test.ts`                                       | Added 2 tests for CSV template and round-trip export (including zero values and RFC 4180 escaping)                                                                                                                                                                          |
| Unit Tests        | `apps/web/src/__tests__/sku-cost-post.test.ts`                                      | Added 3 tests for `resolveCostVersionForDay`                                                                                                                                                                                                                                |
| E2E Tests         | `apps/web/e2e/finance.e2e.ts`, `routes.e2e.ts`, `navigation.e2e.ts`, `empty.e2e.ts` | Updated `/sku-costs` heading assertions (`SKU Cost Management`), drawer editing flow, bulk confirmation dialog, and guided CSV import dialog                                                                                                                                |

---

## 2. Components Created

- `SkuCostEditSheet` (`apps/web/src/components/sku-cost-edit-sheet.tsx`)
- `SkuCostImportDialog` (`apps/web/src/components/sku-cost-import-dialog.tsx`)

---

## 3. API & Database Changes

- **Database Schema Changes:** None. No migrations were required or generated. Existing `sku_costs` and `sku_cost_versions` tables were used.
- **New API Endpoint:** `GET /api/sku-costs/history?sku=<sku>&sellerAccountId=<optional>` (`apps/web/src/app/api/sku-costs/history/route.ts`), protected by `requireApiSession()` and `resolveApiSellerAccount()`.
- **Preserved APIs:** `POST /api/sku-costs` and `POST /api/sku-costs/bulk` remain unchanged, preserving atomic validation and Amazon-SKU verification.

---

## 4. Features Implemented

1. **Overview & Header (Phase 2):**
   - `SKU Cost Management` header with total SKU count badge, last successful listings sync, last cost update timestamp, and `RefreshButton`.
   - 5 clickable overview cards (`Total SKUs`, `Fully configured SKUs`, `Missing COGS`, `Missing packing costs`, `Incomplete configurations`) with active state and mutually exclusive counts (`complete + missingCogs + missingPacking + incomplete === total`).
   - Intentional `0.00` / `0` values are treated as configured, never missing.
2. **Editing Experience (Phase 3):**
   - Dedicated `Edit Costs` drawer (`SkuCostEditSheet`) showing Product Information (title, SKU, ASIN, listing status), Cost Configuration (COGS, packing, GST %, GST mode, optional `effectiveFrom` date with live validation and explanation), unsaved-changes indicator, `Save`/`Cancel`, and Cost History.
3. **12-Column Table (Phase 4):**
   - Selection checkbox, Product (image or placeholder, full title via tooltip + expand toggle, secondary SKU & flags), SKU, ASIN, Listing status (`BUYABLE` → `Buyable`, `DISCOVERABLE` → `Discoverable` with raw code), COGS / unit, Packing / unit, GST %, GST mode, Configuration status badge, Last saved (`Saved` / `Unsaved` + timestamp), and Actions (`Edit Costs`).
   - Sorting, search (SKU/ASIN/title), configuration status filter, listing status filter, column visibility persistence, sticky header, and pagination (`25 / 50 / 100`).
4. **Bulk Edit, Guided CSV Import & CSV Export (Phase 5):**
   - Contextual bulk edit bar shown only when `selected.size > 0`, preserving blank fields, previewing affected SKUs/fields, and requiring confirmation (`Confirm & Apply`).
   - Guided 7-step CSV import dialog preserving atomic backend validation.
   - Real CSV export dropdown covering all 5 scopes: all SKUs, selected SKUs, filtered SKUs, configured costs, and missing-cost SKUs.
5. **Cost History & Profitability Integration (Phase 6):**
   - Per-SKU history view displaying SKU, COGS, packing, GST %, GST mode, effective-from date, saved timestamp, applicability window, and an Order Date Lookup (`resolveCostVersionForDay`).
   - Direct `View cost history` link from `/orders/[orderId]` item cards.
6. **Visual Refinement & Responsive Prioritization (Phase 7):**
   - Right-aligned currency and percentage headers/cells (`COGS / unit`, `Packing / unit`, `GST %`) with `tabular-nums`.
   - Semantic status badge colors (`success` for `Complete`/`Saved`, `warning` for `Missing packing`/`Missing GST configuration`/`Unsaved`, `danger` for `Missing COGS`/`Invalid configuration`, `neutral` for `Incomplete`), always paired with text labels.
   - Responsive mobile layout prioritizing Product identity, Configuration status, and Edit Costs across `1920px`, `1440px`, `1366px`, `768px`, and `390px` with zero horizontal overflow.

---

## 5. Financial & Historical Cost Validation

- `costVersionsAt` (`packages/db/src/finance-summary.ts`) and `upsertSkuCost` (`packages/db/src/sku-costs.ts`) were preserved unmodified:
  - Backdated saves (`effectiveFrom < todayStart`) insert a version at `effectiveFrom` and do not overwrite `sku_costs` when a newer version exists.
  - Historical orders resolve the version in force at `orders.createdTime` (or the earliest version if purchased before the first version).
  - Missing COGS, packing, GST %, or GST mode are never treated as zero; `computeOrderProfit` returns `profitMinor: null` with `PROFIT_UNAVAILABLE_LABELS`.
  - Amazon-reported financial values (`Finance`, `Monthly summary`, `Orders`) are unchanged.

---

## 6. Test Results

- `pnpm lint`: **passed** (all 5 workspace packages).
- `pnpm typecheck`: **passed** (all 5 workspace packages).
- `pnpm format:check`: **passed** (all matched files use Prettier code style).
- `pnpm test` (`pnpm -r --if-present test`):
  - `@amazonxbaj/web`: **32 test files passed** (`135 passed | 26 skipped`, where DB-dependent route tests skip when `DATABASE_URL` is unset).
  - `@amazonxbaj/db`: **19 test files passed** (`4 passed | 113 skipped`, where DB tests skip when `DATABASE_URL` is unset).
  - `@amazonxbaj/spapi` & `@amazonxbaj/worker`: passed.
- `pnpm build`: **passed** (`next build` + `worker tsc` + package typechecks).
- Playwright E2E (`pnpm --filter @amazonxbaj/web exec playwright test e2e/finance.e2e.ts e2e/navigation.e2e.ts e2e/routes.e2e.ts e2e/data-quality.e2e.ts e2e/order-detail.e2e.ts`): **38 passed (23.3s)** against disposable seeded PostgreSQL databases, verifying `/sku-costs` listing, search, filter, drawer editing, validation, bulk edit confirmation, dated bulk edit, atomic CSV import, 5-viewport responsive layout (`1920px`, `1440px`, `1366px`, `768px`, `390px`), `/orders`, `/orders/[orderId]`, `/finance`, `/data-quality`, and `/navigation`.
- Note on full `pnpm e2e` run: In an earlier full-suite run (`90 passed, 8 failed`), 5 pre-existing failures occurred in unrelated specs (`e2e/finance-summary.e2e.ts`, `e2e/returns.e2e.ts`, `e2e/database-error.e2e.ts:59`, `e2e/empty.e2e.ts:65`) that were not modified in this task.
- Docker (`docker compose ps` & HTTP check): `amazonxbaj-web-1` is `Up (healthy)` on port `3001`; unauthenticated `GET http://127.0.0.1:3001/sku-costs` returned HTTP `307` (redirect to `/login`).

---

## 7. Known Limitations

- **Product Images:** `listing_items` and `catalog_items` do not currently store product image URLs from SP-API, so the Product column renders a `Package` placeholder icon until image URLs are synced.
- **CSV Export Scope:** Client-side CSV export writes saved cost values in `SKU_COST_CSV_COLUMNS` format (`sku,cogs,packing,gst_percent,gst_mode,effective_from`) so files are directly re-importable.
- **Unit DB Tests:** DB-backed Vitest tests in `@amazonxbaj/db` and `@amazonxbaj/web` skip when `DATABASE_URL` is not set in the shell environment; DB behavior for `/sku-costs` was exercised end-to-end via Playwright against disposable PostgreSQL databases.
