# Monthly Summary UX Audit (`MONTHLY_SUMMARY_UX_AUDIT.md`)

**Target URL:** `http://127.0.0.1:3001/finance-summary?month=2026-12`  
**Audit Date:** 2026-12-10  
**Scope:** Complete audit of the existing Monthly Summary (`/finance-summary`) route, data/API flow, financial classifications, calculation logic, UX issues, and proposed component structure. **No application code was modified in this phase.**

---

## 1. Current Architecture

The Monthly Summary page is a **Next.js 16 App Router Server Component** (`apps/web/src/app/(app)/finance-summary/page.tsx`) that authenticates the session, resolves the active seller account, and reads synchronized PostgreSQL data via `@amazonxbaj/db`.

- **Route:** `/finance-summary` (accepts optional query parameter `?month=YYYY-MM`).
- **Navigation Entry:** `"Monthly summary"` (`CalendarRange` icon) in `apps/web/src/components/navigation.tsx:53`.
- **Boundary Rules:**
  - All Amazon SP-API calls (`listSummary` and `listBalances`) run offline in `apps/worker`.
  - The web UI reads strictly from PostgreSQL (`fin_summaries`, `fin_summary_lines`, `fin_balances`).
  - As stated on the page (`page.tsx:193`), figures are **account-level figures as reported by Amazon, not reconciled with order data, and never used for order profit**.
- **Loading & Error Boundaries:**
  - `apps/web/src/app/(app)/finance-summary/loading.tsx`: Renders two `Skeleton` lines and `<TableSkeleton label="Loading page…" />`.
  - `apps/web/src/app/(app)/error.tsx`: Shared route-group error boundary (`ErrorState` with optional digest and retry).
- **Existing Page Structure (`apps/web/src/app/(app)/finance-summary/page.tsx`):**
  ```text
  FinanceSummaryPage (Server Component, dynamic via `await connection()`)
  ├── PageHeader
  │   ├── title: "Monthly summary"
  │   ├── description: "Figures as reported by Amazon for the whole account; not reconciled with order data and not used for profit."
  │   └── actions: <RefreshButton />
  ├── Section ("Balances", #balances)
  │   ├── EmptyState ("Balances not synced yet") [when balances.length === 0]
  │   └── Snapshot metadata ("As of <date>. Last updated <IST datetime>.") + BalancesTable
  ├── Month Selector (<nav aria-label="Months">) [when months.length > 0]
  │   └── <Link href="/finance-summary?month=YYYY-MM"> pills
  └── Monthly Summary Section (#summary-month)
      ├── EmptyState ("Not synced yet") [when summaries.length === 0 || !month]
      └── Period metadata ("Up to <periodEnd>. Last updated <IST datetime>.") + SummaryTable
  ```

---

## 2. API & Data Flow

### 2.1 Worker Synchronization (SP-API → PostgreSQL)

There are **no** client-side `/api/finance-summary*` routes. Data enters PostgreSQL via two daily (`24h`) worker jobs in `apps/worker/src/index.ts:37-44`:

1. **Monthly Summary Sync (`apps/worker/src/sync/finance-summary-sync.ts`):**
   - **SP-API Call:** `SpApiClient.listFinancialSummaries` (`packages/spapi/src/client.ts:411-444`) → `GET /finances/2024-06-19/summary` with `marketplaceIds`, `periodStart`, `periodEnd`, and `nextToken` pagination (rate limit: `0.5 req/s`, burst `10` in `packages/spapi/src/rate-limiter.ts:22`).
   - **Validation:** `listSummaryResponseSchema` / `financialSummarySchema` (`packages/spapi/src/finances.ts:101-166`) parses `payload.summaries` and `payload.nextToken`.
   - **Raw Audit Trail:** Saves raw response array to `raw_payloads` with source `finances_summary_v2024_06_19` and external ID `${marketplaceId}:${periodStart}`.
   - **Persistence:** `saveFinancialSummaries` (`packages/db/src/fin-summaries.ts:84-135`) deletes and re-inserts the month's rows for `(sellerAccountId, marketplaceId, periodStart)` inside a single transaction, flattening `breakdowns` recursively into `fin_summary_lines`.
   - **Sync State:** Tracked in `sync_state` under stream `"finances_summary"` with a 30-minute lease.

2. **Balances Sync (`apps/worker/src/sync/finance-balances-sync.ts`):**
   - **SP-API Call:** `SpApiClient.listBalances` (`packages/spapi/src/client.ts:451-468`) → `GET /finances/2024-06-19/balances` with `marketplaceIds` and `nextToken` (no `asOfDate`; rate limit: `0.5 req/s`, burst `10`).
   - **Validation:** `listBalancesResponseSchema` / `financeBalanceSchema` (`packages/spapi/src/finances.ts:124-155`) accepts either `{ payload: { balances, nextToken } }` or `{ balances, nextToken }`.
   - **Raw Audit Trail:** Saves raw response array to `raw_payloads` with source `finances_balances_v2024_06_19` and external ID `${marketplaceId}:${snapshotDate}`.
   - **Persistence:** `saveFinancialBalances` (`packages/db/src/fin-balances.ts:88-117`) replaces all rows for `(sellerAccountId, marketplaceId, snapshotDate)` in one transaction, flattening nested `balances` into `fin_balances`.
   - **Sync State:** Tracked in `sync_state` under stream `"finances_balances"` (isolated from `finances_summary` so a `listBalances` failure does not fail the monthly summary sync).

### 2.2 Database Models

| Table                                                     | Key Columns                                                                                                                                                              | Purpose                                                                                             |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `fin_summaries` (`packages/db/src/schema.ts:270-294`)     | `(sellerAccountId, marketplaceId, accountType, periodStart)` unique; `periodEnd`, `netProceedsMinor` (`bigint`), `currency`, `fetchedAt`                                 | One row per seller, marketplace, Amazon `accountType`, and month (`periodStart` = `YYYY-MM-01`).    |
| `fin_summary_lines` (`packages/db/src/schema.ts:297-311`) | `(summaryId, path)` unique; `breakdownType`, `depth`, `amountMinor` (`bigint`), `currency`                                                                               | Flattened breakdown tree; `path` joins `breakdownType` segments with `"/"` (e.g. `EARNINGS/SALES`). |
| `fin_balances` (`packages/db/src/schema.ts:318-346`)      | `(sellerAccountId, marketplaceId, accountType, snapshotDate, path)` unique; `balanceType`, `depth`, `amountMinor` (`bigint`), `currency`, `lastUpdatedTime`, `fetchedAt` | Point-in-time balance tree per IST `snapshotDate` (`YYYY-MM-DD`).                                   |

### 2.3 Server-Side Web Queries (`apps/web/src/app/(app)/finance-summary/page.tsx:174-182`)

1. `listFinancialSummaryMonths(db, activeAccount.id)` → returns distinct `periodStart` (`YYYY-MM-DD`) values ordered newest first (`desc`).
2. `getFinancialSummaryMonth(db, activeAccount.id, month)` → joins `fin_summaries` + `fin_summary_lines`, ordered by `asc(accountType), asc(path)`.
3. `getLatestFinancialBalances(db, activeAccount.id)` → finds `max(snapshotDate)` for the seller and returns all rows for that date, ordered by `asc(accountType), asc(path)`.

### 2.4 Refresh & Month Selection Behavior

- **Refresh (`apps/web/src/components/refresh-button.tsx`):** Calls `router.refresh()` inside `useTransition()`. This re-renders the Server Component from PostgreSQL while preserving the `?month=` URL parameter; it does **not** trigger an SP-API sync.
- **Month Selection (`page.tsx:29,175-179,216-232`):**
  - Validates `?month=` against `/^\d{4}-\d{2}$/` and appends `"-01"` to query `periodStart`.
  - If `?month=` is omitted or invalid, defaults to `months[0] ?? null` (latest synced month).
  - Month links render as `<Link href="/finance-summary?month=YYYY-MM">` pills with `aria-current="page"` on the active month.

### 2.5 Monthly Date Range Handling (`apps/worker/src/sync/finance-summary-sync.ts:38-80`)

- Uses `IST_OFFSET_MS` (`Asia/Kolkata`) to compute `yesterday` (`now - 24h` in IST).
- `lastMonth = monthStart(yesterday)`.
- **First successful run (`!hasSucceeded`):** Fetches every calendar month from `monthStart(earliestOrderTime)` (or the month before `lastMonth` if no orders exist) through `lastMonth`.
- **Subsequent runs:** Re-fetches only the previous month and `lastMonth` (current month).
- **Period End:** `min(lastDayOfMonth(month), yesterday)`.
  - _Important boundary:_ On the 1st of a month in IST (e.g. `2026-12-01`), `yesterday` is `2026-11-30`, so `2026-12` is not synced until December 2 IST. Navigating directly to `/finance-summary?month=2026-12` before that sync completes shows `"Not synced yet"`.

---

## 3. Financial Classifications & Data Semantics

### 3.1 Account Types (`partnerMetadata.accountType`)

- **`COD_FEES`** (`listSummary`): Amazon India account-level bucket tracking Cash-on-Delivery (COD) order settlement activity and associated fees.
- **`ELECTRONIC_TRANSACTIONS`** (`listSummary`): Amazon India account-level bucket tracking prepaid/electronic payment order settlement activity and associated fees.
- **Note on `listBalances`:** `listBalances` carries its own `partnerMetadata.accountType` (e.g., `"Standard Orders"` in `packages/shared/src/testing/order-fixtures.ts:802`) rather than `COD_FEES` / `ELECTRONIC_TRANSACTIONS`.

### 3.2 Transaction Category Mappings

- **No custom category mapping is performed on `/finance-summary`.** `flattenBreakdowns` (`packages/db/src/fin-summaries.ts:63-77`) stores Amazon's `breakdownType` strings verbatim and `SummaryTable` displays the raw `breakdownType` in monospace.
- By contrast, order-level `listTransactions` (`packages/db/src/finance-summary.ts`) maps per-order breakdown lines into `productChargesMinor`, `taxMinor`, `tcsMinor`, `amazonFeesMinor`, `promoRebatesMinor`, `otherChargesMinor`, and `netSettlementMinor`. Those order-level mappings are intentionally **separate** from `fin_summaries`.

### 3.3 Distinction Between Financial Concepts

| Concept                             | Source & Location                                                                                                                                         | Meaning & Rules                                                                                                                                                                        |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Amazon-reported earnings**        | `listSummary` → `EARNINGS` (`depth = 0`) and children such as `SALES`, `PRODUCT_TAX`, `PROMOTIONAL_REBATES` (verified in `FINANCE_SUMMARY_FIXTURE`)       | Gross customer-facing inflows and promotional rebates as categorized by Amazon at the account level for the month.                                                                     |
| **Amazon service charges and fees** | `listSummary` → `AMAZON_SERVICE_CHARGES_AND_FEES` (`depth = 0`) and children such as `AMAZON_FEES`, `ADVERTISING` (verified in `FINANCE_SUMMARY_FIXTURE`) | Negative amounts representing Amazon commissions, fulfillment/closing fees, and advertising spend charged at the account level.                                                        |
| **Deductions and withholdings**     | `listSummary` (any additional top-level `breakdownType` returned by Amazon) & `listBalances` (`ACCOUNT_LEVEL_RESERVE`)                                    | Account-level withholdings, tax deductions, or reserves. Note: `fin-summaries.ts` does not hardcode specific deduction keys; any `breakdownType` Amazon returns is preserved verbatim. |
| **Net proceeds**                    | `fin_summaries.netProceedsMinor` (from `summary.netProceeds`)                                                                                             | Amazon's reported net account-level proceeds for the `(accountType, periodStart..periodEnd)`. Equal to the sum of `depth = 0` breakdown groups, **not** order profit.                  |
| **Available balance**               | `listBalances` → `AVAILABLE` (under `TOTAL` in `FINANCE_BALANCES_FIXTURE`)                                                                                | Point-in-time funds currently eligible for disbursement to the seller's bank account.                                                                                                  |
| **Reserved balance**                | `listBalances` → `RESERVED` (under `TOTAL` in `FINANCE_BALANCES_FIXTURE`)                                                                                 | Point-in-time funds held by Amazon and not yet eligible for payout (`DEFERRED` + `ACCOUNT_LEVEL_RESERVE` in the fixture).                                                              |
| **Deferred balance**                | `listBalances` → `DEFERRED` (under `RESERVED` in `FINANCE_BALANCES_FIXTURE`)                                                                              | Point-in-time account-level funds from recent orders held until delivery/return-window maturity. Distinct from order-level `fin_transactions.transaction_status = "DEFERRED"`.         |

### 3.4 Overlapping Categories & Double-Counting Guards

1. **Tree Hierarchy (`depth = 0` vs `depth >= 1`):** Both `fin_summary_lines` and `fin_balances` store a flattened tree. Parent rows (`EARNINGS`, `AMAZON_SERVICE_CHARGES_AND_FEES`, `TOTAL`, `RESERVED`) are **sums of their child rows**. Never sum rows vertically across depths.
2. **`Net proceeds` vs Breakdowns:** `netProceedsMinor` already includes all `depth = 0` breakdown groups. Never add `netProceedsMinor` to `EARNINGS` or `AMAZON_SERVICE_CHARGES_AND_FEES`.
3. **Monthly Summary vs Order-Level Finances (`/finance`, `/orders/[orderId]`):** `fin_summaries` contains account-level aggregates (including non-order items like `ADVERTISING`) and is **not** reconciled with `fin_transactions`. Never combine them or feed `fin_summaries` into order profit.
4. **Balances (`fin_balances`) vs Monthly Summary (`fin_summaries`):** `fin_balances` is a cumulative point-in-time snapshot; `fin_summaries` is a monthly flow. Never add them together.
5. **Cross-Account `Total` (`COD_FEES` + `ELECTRONIC_TRANSACTIONS`):** These are disjoint `accountType` buckets for the same period, so horizontal summation across account types is valid when all present cells share currency `"INR"`.

---

## 4. Calculation Logic

- **Precision:** All monetary values are converted at ingestion using `toMinorUnits` (`packages/db/src/money.ts`) into `bigint` paise (2 decimal places for `INR`; values with >2 decimal places throw rather than rounding). No floating-point arithmetic is used.
- **Horizontal Cross-Account Total (`total()` in `apps/web/src/app/(app)/finance-summary/page.tsx:40-49`):**
  - Filters out `undefined` cells (where an `accountType` lacks a given `path`, e.g., `COD_FEES` has no `ADVERTISING` line).
  - Returns `NOT_AVAILABLE` (`"Not available"`) if `present.length === 0` or any cell has `currency !== "INR"`.
  - Otherwise sums `amountMinor` using `BigInt` (`0n`) and formats via `formatStoredAmount(..., "INR")` (`₹` with Indian digit grouping, e.g., `₹1,23,456.78`).
- **Sorting:** Both `SummaryTable` and `BalancesTable` sort `path` keys lexicographically (`[...keys].sort()`). Because `"/"` (ASCII 47) sorts before letters and `"_"`, child rows (`EARNINGS/SALES`) immediately follow their parent (`EARNINGS`).

---

## 5. UX Audit Findings

1. **Raw API Identifiers Exposed as UI Copy:**
   - `SummaryTable` and `BalancesTable` render raw `breakdownType`, `balanceType`, and `accountType` strings in monospace (`COD_FEES`, `ELECTRONIC_TRANSACTIONS`, `AMAZON_SERVICE_CHARGES_AND_FEES`, `ACCOUNT_LEVEL_RESERVE`). Sellers expect human-readable labels (e.g., `"COD Fees"`, `"Electronic Transactions"`, `"Amazon Service Charges & Fees"`, `"Account-Level Reserve"`) with the raw code optionally available as secondary metadata or tooltip.
2. **Flat Table Visualizes Hierarchy Weakly (Double-Counting Risk for Readers):**
   - Parent groups (`depth === 0`) and child lines (`depth >= 1`) sit in the same flat table differentiated only by `font-semibold` and `pl-8`/`pl-14`. There is no visual grouping, collapsible section, or subtotal styling to make clear that child lines roll up into their parent and should not be added to it.
3. **No Top-Level KPI Summary Strip:**
   - Users must scan the bottom of `SummaryTable` for `Net proceeds` and manually scan `BalancesTable` for `TOTAL`, `AVAILABLE`, and `RESERVED`. Using `StatCard` (`apps/web/src/components/stat-card.tsx`) for key headline metrics (e.g., Available Balance, Reserved Balance, Monthly Net Proceeds) would give immediate scannability while preserving the account-level disclaimer.
4. **Balances Total Column Missing for Multi-Account Responses:**
   - `SummaryTable` includes a `Total` column across `accountType`s, whereas `BalancesTable` does not. If Amazon returns multiple `accountType` columns in `listBalances`, there is no cross-account total.
5. **Misleading "Refresh" Button & Missing Sync Context:**
   - `RefreshButton` says `"Refresh"` and only calls `router.refresh()` (re-reading Postgres). Users may expect it to fetch from Amazon. Adding a brief sync cadence note (e.g., `"Synced daily by worker"`) or linking to `/sync-health` clarifies freshness.
6. **Month Selector Scalability & Unsynced Current Month:**
   - `<nav aria-label="Months">` renders every synced month as a wrapping pill list, which becomes crowded over 12+ months.
   - Navigating to `?month=2026-12` when only prior months are synced shows `"Not synced yet"` without explaining _why_ (e.g., `"December 2026 has not been synced yet. Select a synced month above or wait for the next daily sync."`).
7. **Notice / Disclaimer Prominence:**
   - The critical accounting boundary (`"not reconciled with order data and not used for profit"`) is in the muted `PageHeader` description, where it is easily overlooked. A subtle, explicit info banner or card note near the figures reinforces the distinction from `/finance` and `/orders/[orderId]`.

---

## 6. Proposed Component Structure (Phase 2 Blueprint)

Keep the Server Component data-fetching boundary in `apps/web/src/app/(app)/finance-summary/page.tsx` and extract focused, testable presentation components under `apps/web/src/components/finance-summary/`:

```text
apps/web/src/app/(app)/finance-summary/page.tsx (Server Component)
└── FinanceSummaryView
    ├── PageHeader (title, RefreshButton, link to /sync-health)
    ├── AccountLevelNotice (explicit banner: Amazon account-level figures; not reconciled with orders or profit)
    ├── BalancesSection (components/finance-summary/balances-section.tsx)
    │   ├── Headline StatCards (Total, Available, Reserved / Deferred) [when INR & single/summable]
    │   └── BalancesTreeTable (human-readable labels, clear parent/child visual hierarchy)
    ├── MonthSelector (components/finance-summary/month-selector.tsx)
    │   └── Accessible month pills / select for many months + clear active state
    └── MonthlySummarySection (components/finance-summary/monthly-summary-section.tsx)
        ├── Headline StatCards (Earnings, Service Charges & Fees, Net Proceeds)
        ├── SummaryBreakdownTable (grouped parent sections + indented child lines + Total column)
        └── Contextual EmptyState (distinguishes "never synced" vs "requested month not yet synced")
```

### Pure Formatting & Label Helpers (`apps/web/src/components/finance-summary/labels.ts`)

- Map known Amazon `accountType`, `breakdownType`, and `balanceType` keys to human-readable labels, falling back cleanly (e.g., title-casing unknown keys) so newly introduced Amazon breakdown types never break rendering.
- Keep all money math in `bigint` paise using `formatStoredAmount` and `total()` with strict `"INR"` currency checks.
