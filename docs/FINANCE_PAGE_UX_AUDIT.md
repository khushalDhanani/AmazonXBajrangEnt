# Finance Page Architecture & UX Audit (`docs/FINANCE_PAGE_UX_AUDIT.md`)

**Target URL:** `http://127.0.0.1:3001/finance`  
**Audit Date:** 2026-12-10  
**Scope:** Complete inspection of `/finance` route, URL query parser, database queries (`listFinanceOrders`, `listFinancesSyncStatus`), financial aggregation rules, UX evaluation, and proposed redesign architecture. **No application code was modified.**

---

## 1. Verified Technology Stack

- **Framework:** Next.js `^16.4.6` (App Router, React `^19.3.1`, React Server Components + client islands)
- **Styling & UI:** Tailwind CSS `^4.3.5`, `shadcn` (`4.23.1`) / `radix-ui` (`1.8.1`), `lucide-react` (`1.81.0`)
- **Database:** PostgreSQL + Drizzle ORM (`packages/db`), money stored as `bigint` minor units (paise)
- **SP-API Stream:** Finances API `v2024-06-19` (`listTransactions`, synced by `apps/worker`)

---

## 2. Current Architecture & Component Hierarchy

- **Route:** `apps/web/src/app/(app)/finance/page.tsx` (`FinancePage`, dynamic via `await connection()`)
- **Loading Boundary:** `apps/web/src/app/(app)/finance/loading.tsx` (2 `Skeleton` lines + `TableSkeleton`)
- **Error Boundary:** Shared `apps/web/src/app/(app)/error.tsx`
- **URL State & Query Parser:** `apps/web/src/lib/finance-query.ts` (`parseFinancePageState`, `toFinanceOrdersQuery`, `hasActiveFinanceFilters`, `financeHref`)
- **DB Queries:** `packages/db/src/finance-summary.ts` (`listFinanceOrders`, `listFinancesSyncStatus`, `summarizeOrderFinances`)

```text
FinancePage (Server Component)
├── PageHeader
│   ├── title: "Finance"
│   ├── description: per-account finances sync status (lastSuccessAt, lastError)
│   └── actions: <RefreshButton />
├── Section ("Finance metrics", 4 static StatCards)
│   ├── Net settlement (posted orders only)
│   ├── Deferred (deferred orders only — not yet released)
│   ├── Amazon fees (posted orders only)
│   └── Fees pending (pending orders count)
└── Orders Content
    ├── FinanceFilters (<form method="get" action="/finance">)
    │   ├── Search (`q`: order ID, SKU, or ASIN)
    │   ├── Purchased from (`from`, date)
    │   ├── Purchased to (`to`, date)
    │   ├── Finance status (`status`: all | settled | pending)
    │   └── Apply + Clear filters
    ├── EmptyState ("No orders synced yet" | "No orders match these filters")
    ├── Section ("Orders and finance")
    │   ├── 2-row header Table (Order API group + Finances API group)
    │   └── FinancePagination (Showing X–Y of Z, PageSizeSelect 10/25/50/100, Previous/Next)
    └── Unclassified breakdown lines Card (when aggregates.unclassifiedTotals.length > 0)
```

---

## 3. Data & Business Rules (Must Preserve)

1. **Amazon-Only Boundary:** `/finance` displays **only** Amazon Orders API and Finances API `v2024-06-19` figures. It must **never** include seller-input COGS, packing, GST, or net profit columns/tabs (enforced by `apps/web/e2e/finance.e2e.ts`).
2. **Settlement Statuses (`FinanceOrderRow["finance"]["status"]`):**
   - `posted`: Released transactions (`Badge variant="success"` `"Posted"`).
   - `deferred`: Funds held by Amazon until delivery (`Badge variant="info"` `"Deferred"` + `"Not yet released"`). Excluded from `Net settlement` and `Amazon fees` totals; summed separately in `Deferred`.
   - `pending`: Non-cancelled order awaiting Finances API transactions (`Badge variant="warning"` `"Pending"`).
   - `not_applicable`: Cancelled order with no transactions (`Badge variant="neutral"` `"Not applicable"`), never shown as `₹0.00`.
3. **Unclassified Breakdowns:** Unmapped Amazon breakdown types are included in `Other / unclassified` and surfaced in the `Unclassified breakdown lines` card.

---

## 4. Current UX Problems

1. **Static KPI Cards:** The 4 `StatCard`s are not clickable. Clicking `Fees pending` or `Deferred` does not filter the table (unlike `/sku-costs` or `/` Dashboard).
2. **Two-Row Sticky Header Misalignment:** Row 1 (`Order (Amazon Orders API)` | `Amazon Finances API transactions`) is not sticky, while Row 2 (`Order ID`, `Purchase date`, ...) is `sticky top-0`, causing inconsistent scroll behavior.
3. **No Sorting or Column Visibility:** Users cannot sort by `Purchase date`, `Product charges`, `Amazon fees`, or `Net settlement`, nor hide/show breakdown columns on smaller screens.
4. **No CSV Export:** Unlike `/orders` (`/api/orders/export`) and `/sku-costs`, `/finance` has no CSV export for filtered settlement data.
5. **Missing `tabular-nums` & Quick Date Presets:** Currency cells in `page.tsx` lack `tabular-nums`, and the filter bar lacks quick date presets (`Last 7d`, `Last 30d`, `This month`).
6. **Sub-Status Filtering:** `Finance status` only offers `all | settled | pending` (lumping `posted` and `deferred` together under `settled`).

---

## 5. Proposed Page Architecture (Future Phase)

1. **Clickable KPI Cards:** Link `Net settlement` / `Amazon fees` → `?status=posted` (or `settled`), `Deferred` → `?status=deferred`, `Fees pending` → `?status=pending` with active card highlight.
2. **Client Table Island (`FinanceOrdersTable`):**
   - Sortable column headers (`createdTime`, `productCharges`, `amazonFees`, `netSettlement`).
   - `Columns` visibility dropdown (`localStorage` persisted).
   - `tabular-nums` on all currency cells and clean single-row sticky header (with subtle group indicator or `Product charges`–`Net settlement` columns).
3. **CSV Export (`GET /api/finance/export` or client export):** Export filtered settlement rows respecting active search, date range, and finance status.
4. **Quick Date Presets:** `Last 7 days`, `Last 30 days`, `This month` chips in `FinanceFilters`.

---

## 6. Files Requiring Modification (Future Implementation Phase)

| Area      | File                                                                          | Planned Purpose                                                                               |
| :-------- | :---------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------- |
| DB Query  | `packages/db/src/finance-summary.ts`                                          | Support optional `posted` / `deferred` filter and sort field/direction in `listFinanceOrders` |
| URL State | `apps/web/src/lib/finance-query.ts`                                           | Add `sort`, `dir`, and optional `posted` / `deferred` status values                           |
| Table UI  | `apps/web/src/components/finance-table.tsx` _(new)_                           | Sortable, column-toggleable table with `tabular-nums` and CSV export                          |
| Page RSC  | `apps/web/src/app/(app)/finance/page.tsx`                                     | Clickable `StatCard`s, date presets, and `FinanceTable` integration                           |
| Tests     | `apps/web/src/__tests__/finance-query.test.ts`, `apps/web/e2e/finance.e2e.ts` | Unit & E2E verification preserving Amazon-only invariants                                     |
