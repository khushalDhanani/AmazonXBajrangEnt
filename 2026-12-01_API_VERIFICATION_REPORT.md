# API verification report — 2026-12-01

What in the project is proven against Amazon and what is not. Read-only: no source was changed by this check.

Sources:

- Amazon's official SP-API docs (developer-docs.amazon), each reference page read on 2026-12-01.
- The development database, read-only: names and statuses only, never buyer data. It held 659 real finance transactions, 255 real orders (all `MERCHANT`) and 53 seller-fulfilled returns synced from the India store.
- The code's own "unverified" comments.

## Invented: no API or doc behind it

1. ~~`tax_lines` table~~: removed on 2026-12-01 by migration `0016_wakeful_omega_sentinel` (it had 0 rows and nothing read or wrote it).

## Not proven against the API

2. GST and TCS profit rules (`packages/db/src/finance-summary.ts:595`). These are accounting rules, not Amazon API facts, and no confirmation is recorded in the repo:
   - TCS is claimable, so it is added back to profit.
   - Each fee's `Tax` line is input credit.
   - Net GST payable = output tax + fee tax − purchase GST.
   - Purchase GST when costs include GST: `(COGS + packing) × rate / (1 + rate)`.
3. `listBalances` (Finances v2024-06-19): verified live on 2026-12-01 (HTTP 200 in the India store, 10 balances saved). Proven: one `TOTAL` per account type (`COD_FEES`, `ELECTRONIC_TRANSACTIONS`) with `AVAILABLE` and `RESERVED` under it, and `DEFERRED` and `ACCOUNT_LEVEL_RESERVE` under `RESERVED`; the amounts add up that way; only the `TOTAL` carries `partnerMetadata`, `asOfDate` and `lastUpdatedTime`; `lastUpdatedTime` has an offset (for example `+05:30`). Still unverified: the top-level wrapper (`balances` or `payload.balances`), because the worker stores only the parsed list; the parser keeps accepting both.
4. FBA (Amazon-fulfilled) paths. No FBA orders or FBA returns exist in the synced data. The FBA returns report columns are documented (see below), but the `return-date` format is undocumented, and using `license-plate-number` as the return event ID is our own choice.

## Proven by real India data, not by the docs

5. Finance breakdown names. The docs define `breakdownType` as a free string with no list; their examples even use other spellings ("Product Charges"). The real data contains every name the profit code relies on: `ProductCharges`, `Tax`, `TaxCollectedAtSource`, `AmazonFees`, `PromoRebates`, and fee names such as `Commission`, `FixedClosingFee`, `MFNPostageFee` and `RefundCommission`. Amazon could rename them without notice.
6. Seller-fulfilled returns report (`GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE`): column names and the date format (for example "26-Nov-2026") come from real India reports; the docs give display names only.
7. `listSummary` wraps its response in `payload` in the live India response; the docs show it without.

## Confirmed by the docs

8. Orders v2026-01-01 fulfillment status enum: `PENDING_AVAILABILITY`, `PENDING`, `UNSHIPPED`, `PARTIALLY_SHIPPED`, `SHIPPED`, `CANCELLED`, `UNFULFILLABLE`. The real data shows `SHIPPED` and `CANCELLED`.
9. Package status enum: `PENDING`, `IN_TRANSIT`, `SHIPPED`, `DELIVERED`, `CANCELLED`, `UNDELIVERABLE`. The real data shows all but `SHIPPED`.
10. Finance `transactionStatus` values `DEFERRED`, `RELEASED` and `DEFERRED_RELEASED`: listed in the field description (not a schema enum), and all present in the real data.
11. `relatedIdentifierName`: `RELEASE_TRANSACTION_ID` and `DEFERRED_TRANSACTION_ID` are in the response enum. The code filters only on `ORDER_ID`, which the docs allow as a filter.
12. Rate limits (rate per second / burst), all from the reference pages' usage plan tables:

    | Operation                  | Limit       |
    | -------------------------- | ----------- |
    | searchOrders (v2026-01-01) | 0.0056 / 20 |
    | getOrder (v2026-01-01)     | 0.5 / 30    |
    | createReport               | 0.0167 / 15 |
    | getReport                  | 2 / 15      |
    | getReportDocument          | 0.0167 / 15 |
    | listTransactions           | 0.5 / 10    |
    | listSummary                | 0.5 / 10    |
    | listBalances               | 0.5 / 10    |
    | searchListingsItems        | 5 / 5       |
    | getCatalogItem             | 2 / 2       |

13. FBA customer returns report (`GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA`): the 8 columns the code reads (`order-id`, `sku`, `asin`, `return-date`, `license-plate-number`, `quantity`, `reason`, `status`) are documented.

## Smaller notes (not API issues)

- `DEFAULT_RATE_LIMIT` (1 / 5) in `packages/spapi/src/rate-limiter.ts` is marked unverified, but every operation the project calls has its own documented limit, so it is not used.
- The sync health "stale after" times in `packages/db/src/sync-state.ts` copy the worker's schedule by hand (marked as a shortcut in the code).

## Open decisions

- Item 1: done (table dropped).
- Item 2: have the GST and TCS profit rules confirmed by a CA.
- Item 3: done, except the top-level wrapper (kept as both shapes by decision).
