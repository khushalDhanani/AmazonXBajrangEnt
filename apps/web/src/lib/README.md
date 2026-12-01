# src/lib

## Overview

Pure helpers shared by pages and components: display formatting, URL query state for the orders and finance pages, INR/GST form input parsing and SKU cost CSV parsing.

## Interface

- `format.ts`: `NOT_AVAILABLE`, `formatINR`, `formatStoredAmount`, `formatDateTime`, `formatRelativeDeadline`, `formatText`, `DeadlineTone`, `RelativeDeadline`.
- `orders-query.ts`: `PAGE_SIZES` (10, 25, 50, 100), `DEFAULT_PAGE_SIZE` (50), `FULFILLED_BY_OPTIONS` (`MERCHANT`, `AMAZON`), `ALL`, `OrdersPageState`, `parseOrdersPageState`, `toOrderListQuery`, `hasActiveFilters`, `ordersHref`, `sortHref`.
- `finance-query.ts`: `FINANCE_FILTER_STATUSES`, `PROFIT_UNAVAILABLE_LABELS`, `FinancePageState`, `parseFinancePageState`, `toFinanceOrdersQuery`, `hasActiveFinanceFilters`, `financeHref`; it also re-exports `parseInrInput`, `formatPaiseInput`, `parseGstRateInput`, `formatGstRateInput` and `ParsedInrInput` from `inr-input.ts`.
- `inr-input.ts`: `parseInrInput` (to `bigint` paise), `formatPaiseInput`, `parseGstRateInput` (basis points), `formatGstRateInput`; types `ParsedInrInput`, `ParsedGstRateInput`.
- `sku-cost-csv.ts`: `SKU_COST_CSV_COLUMNS` (`sku`, `cogs`, `packing`, `gst_percent`, `gst_mode`), `BulkSkuCostRow`, `validateBulkRow`, `parseSkuCostCsv`.
- `utils.ts:cn` - class name merge.

## Invariants

- Money is display-formatted only via `formatINR` / `formatStoredAmount`; missing values render `NOT_AVAILABLE` ("Not available"), never zero (`format.ts`).
- Dates display via `formatDateTime` (Asia/Kolkata, per project policy).
- Money input is parsed to integer paise (`bigint`), no floats (`inr-input.ts:parseInrInput`).

## Side Effects

- None.

## Verification

- Run: `pnpm --filter @amazonxbaj/web test`
