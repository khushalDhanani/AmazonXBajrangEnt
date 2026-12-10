# Monthly Summary Redesign Report (`MONTHLY_SUMMARY_REDESIGN_REPORT.md`)

**Route:** `/finance-summary` (`http://127.0.0.1:3001/finance-summary?month=2026-12`)  
**Report Date:** 2026-12-10  
**Scope:** Phases 1–8 (Audit, Overview Redesign, Account Balance UX, Financial Breakdown Redesign, Monthly Financial Trends, Report Interactions, UI Polish, and QA).

---

## 1. Implementation Details & Files Modified

### New Files

- `docs/MONTHLY_SUMMARY_UX_AUDIT.md`: Phase 1 architectural, API, financial, and UX audit.
- `apps/web/src/components/finance-summary/summary-kpis.ts`: Pure `BigInt` paise aggregation for the 4 top-level KPIs (`EARNINGS`, `AMAZON_SERVICE_CHARGES_AND_FEES`, `DEDUCTIONS_AND_WITHHOLDINGS`, `netProceedsMinor`) and IST month helpers (`currentIstMonth`, `shiftMonth`, `buildSelectableYears`).
- `apps/web/src/components/finance-summary/month-selector.tsx`: Client month selector with Previous/Next month, Month & Year `<Select>` dropdowns, `Current month` button, synced-period status badge, and URL `?month=YYYY-MM` synchronization.
- `apps/web/src/components/finance-summary/summary-kpi-cards.tsx`: Four primary KPI cards with semantic accents, explicit text badges, INR formatting, and contextual tooltips.
- `apps/web/src/components/finance-summary/balance-helpers.ts`: Pure `BigInt` balance overview and `COD_FEES` vs `ELECTRONIC_TRANSACTIONS` matrix builders (never adding `DEFERRED` to `RESERVED` or `AVAILABLE` to `TOTAL`).
- `apps/web/src/components/finance-summary/balances-section.tsx`: Seller-facing balance cards (`Total account balance`, `Available balance`, `Reserved balance`, `Deferred balance`), preserved timestamps, and expandable `Detailed balance breakdown` (responsive desktop table + mobile stacked cards).
- `apps/web/src/components/finance-summary/breakdown-helpers.ts`: Seller-friendly category/line label mappings and `depth === 0` grouping using only categories actually returned by Amazon's API.
- `apps/web/src/components/finance-summary/monthly-breakdown-section.tsx` & `monthly-breakdown-client.tsx`: Interactive grouped expandable breakdown with search, category/source/type filters, Expand/Collapse all, inline value copy buttons, CSV exports, and mobile stacked cards.
- `apps/web/src/components/finance-summary/csv-export.ts` & `export-balances-button.tsx`: Exact `BigInt` paise-to-decimal CSV generators for monthly summary, category-wise breakdown, and balance breakdown exports.
- `apps/web/src/components/finance-summary/trends-helpers.ts` & `monthly-trends-section.tsx`: Month-over-month comparison cards (`Sales growth`, `Amazon fee changes`, `Advertising expenditure`, `Net proceeds changes`), partial-month coverage warning, SVG line charts (`Earnings vs deductions`, `Net proceeds trend`), and horizontal bar chart (`Category-wise fee breakdown`).
- `apps/web/src/app/(app)/finance-summary/error.tsx`: Route-level error boundary with retry.
- Unit test suites:
  - `apps/web/src/__tests__/finance-summary-kpis.test.ts` (7 tests)
  - `apps/web/src/__tests__/finance-summary-balances.test.ts` (5 tests)
  - `apps/web/src/__tests__/finance-summary-breakdown.test.ts` (2 tests)
  - `apps/web/src/__tests__/finance-summary-trends.test.ts` (5 tests)
  - `apps/web/src/__tests__/finance-summary-export.test.ts` (4 tests)
  - `apps/web/src/__tests__/finance-summary-qa.test.ts` (3 tests)

### Modified Files

- `apps/web/src/app/(app)/finance-summary/page.tsx`: Redesigned Server Component integrating the new header, `MonthSelector`, secondary account-level disclaimer, `SummaryKpiCards`, `BalancesSection`, `MonthlyBreakdownSection`, and `MonthlyTrendsSection`.
- `apps/web/e2e/finance-summary.e2e.ts`: Updated E2E assertions for the redesigned UI.

---

## 2. Calculation Verification & API Validation (December 2026)

Verified directly against PostgreSQL (`fin_summaries`, `fin_summary_lines`, `fin_balances` in `seller_dashboard`):

### 2.1 Account Balances (`snapshot_date = 2026-12-10`)

| Balance Classification                |                   `COD_FEES` |    `ELECTRONIC_TRANSACTIONS` | Combined Total |
| ------------------------------------- | ---------------------------: | ---------------------------: | -------------: |
| `TOTAL` (`depth = 0`)                 | ₹24,409.54 (`2440954` paise) | ₹45,921.05 (`4592105` paise) | **₹70,330.59** |
| `AVAILABLE` (`depth = 1`)             |      ₹519.95 (`51995` paise) |   ₹6,721.36 (`672136` paise) |  **₹7,241.31** |
| `RESERVED` (`depth = 1`)              | ₹23,889.59 (`2388959` paise) | ₹39,199.69 (`3919969` paise) | **₹63,089.28** |
| `ACCOUNT_LEVEL_RESERVE` (`depth = 2`) |            ₹0.00 (`0` paise) |            ₹0.00 (`0` paise) |      **₹0.00** |
| `DEFERRED` (`depth = 2`)              | ₹23,889.59 (`2388959` paise) | ₹39,199.69 (`3919969` paise) | **₹63,089.28** |

- `COD_FEES`: `519.95 + 2,3889.59 = ₹24,409.54` (exact).
- `ELECTRONIC_TRANSACTIONS`: `6,721.36 + 39,199.69 = ₹45,921.05` (exact).
- `DEFERRED` is **not** added to `RESERVED` (`RESERVED` already equals `DEFERRED + ACCOUNT_LEVEL_RESERVE`).

### 2.2 Monthly Report (`period_start = 2026-12-01`, `period_end = 2026-12-09`)

| Group / Category                                                             |     `COD_FEES` | `ELECTRONIC_TRANSACTIONS` |  Combined Total |
| ---------------------------------------------------------------------------- | -------------: | ------------------------: | --------------: |
| **Earnings (`EARNINGS`, `depth = 0`)**                                       | **₹22,916.25** |            **₹40,165.87** |  **₹63,082.12** |
| └ Sales (`SALES`)                                                            |     ₹19,760.57 |                ₹34,819.26 |      ₹54,579.83 |
| └ Product taxes (`PRODUCT_TAX`)                                              |      ₹3,458.00 |                 ₹6,125.04 |       ₹9,583.04 |
| └ Promotional rebates (`PROMOTIONAL_REBATES`)                                |       -₹302.32 |                  -₹778.43 |      -₹1,080.75 |
| **Amazon charges (`AMAZON_SERVICE_CHARGES_AND_FEES`, `depth = 0`)**          | **-₹5,397.22** |           **-₹10,678.15** | **-₹16,075.37** |
| └ Amazon fees (`AMAZON_FEES`)                                                |     -₹5,550.72 |               -₹10,035.90 |     -₹15,586.62 |
| └ Advertising (`ADVERTISING`)                                                |  Not available |                  -₹642.25 |        -₹642.25 |
| └ Reimbursements (`REIMBURSEMENTS`)                                          |        ₹153.50 |             Not available |         ₹153.50 |
| **Deductions and withholdings (`DEDUCTIONS_AND_WITHHOLDINGS`, `depth = 0`)** |    **-₹95.44** |              **-₹170.11** |    **-₹265.55** |
| └ TCS (`TCS`)                                                                |        -₹95.44 |                  -₹170.11 |        -₹265.55 |
| **Net proceeds (`netProceedsMinor`)**                                        | **₹17,423.59** |            **₹29,317.61** |  **₹46,741.20** |

- **Reconciliation Check:** `₹63,082.12 - ₹16,075.37 - ₹265.55 = ₹46,741.20` (`6308212n - 1607537n - 26555n === 4674120n`) — **Exact match**.
- Every `depth = 0` group total equals the exact sum of its `depth = 1` child rows for both `COD_FEES` and `ELECTRONIC_TRANSACTIONS`.

---

## 3. Verification & Test Results

| Check                                                                  | Command                                                                                                                                             | Result                                                                                                                              |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Web unit tests (incl. 26 new finance-summary tests)                    | `pnpm --filter @amazonxbaj/web test`                                                                                                                | **Passed** — 28 test files passed (111 passed, 24 skipped DB-dependent route/schema tests in unrelated suites)                      |
| DB regression tests (order profitability + summaries + balances)       | `pnpm --filter @amazonxbaj/db test -- src/__tests__/finance-summary.test.ts src/__tests__/fin-summaries.test.ts src/__tests__/fin-balances.test.ts` | **Passed** — 19 test files passed, 115 passed (0 skipped) against PostgreSQL                                                        |
| Workspace lint                                                         | `pnpm lint`                                                                                                                                         | **Passed** across all 5 packages                                                                                                    |
| Workspace typecheck                                                    | `pnpm typecheck`                                                                                                                                    | **Passed** across all 5 packages                                                                                                    |
| Docker `web` build & health                                            | `docker compose up -d --build web` & `docker compose ps`                                                                                            | **Passed** — `amazonxbaj-web-1` rebuilt and `healthy` on port 3001                                                                  |
| Live responsive check (`1920px`, `1440px`, `1366px`, `768px`, `390px`) | Chrome browser verification on `http://127.0.0.1:3001/finance-summary?month=2026-12`                                                                | **Passed** — `scrollWidth <= innerWidth` and 0 overlapping text elements at all 5 widths                                            |
| Playwright E2E suite                                                   | `pnpm e2e`                                                                                                                                          | **Not executed** in this session (test assertions in `apps/web/e2e/finance-summary.e2e.ts` were updated to match the redesigned UI) |

---

## 4. Regression & Boundary Confirmation

- `git status --short` confirms **no** order-level profitability files (`packages/db/src/finance-summary.ts`, `apps/web/src/components/order-detail/*`, `apps/web/src/app/(app)/orders/*`, `apps/web/src/app/(app)/finance/*`) were modified.
- All 33 order-level profitability tests in `packages/db/src/__tests__/finance-summary.test.ts` passed against PostgreSQL.
- Account-level `fin_summaries` figures remain strictly separated from order-level profit calculations.

---

## 5. Known Limitations

- **Playwright E2E (`pnpm e2e`):** Not executed against disposable E2E databases in this session; should be run before merging if full E2E CI gating is required.
- **Per-transaction descriptions & reference IDs:** `fin_summaries` / `fin_summary_lines` (SP-API `listSummary`) only provide account-level category aggregates, not individual transaction descriptions or order reference IDs (those live on `/finance` and `/orders/[orderId]` via `listTransactions`). Search on `/finance-summary` is therefore scoped to category labels, human-readable names, and original Amazon classification codes.
- **Currency scope:** Cross-account horizontal totals and comparison cards require `"INR"` across all contributing rows and display `"Not available"` for non-INR currencies.
