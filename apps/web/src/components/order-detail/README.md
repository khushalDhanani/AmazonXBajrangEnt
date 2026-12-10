# src/components/order-detail

## Overview

Components and view-model builders for the `/orders/[orderId]` page: header, shipments, items and costs, finance ledger, profit waterfall and return treatment.

## Interface

- Components: `OrderHeader`, `OrderKpiStrip`, `InfoTooltip`, `CopyTextButton`, `ShipmentSection`, `DetailsGroup`, `ItemsCostsTable`, `ItemCostForm` (`ItemCostFormValues`), `ItemReturnMark`, `ReturnTreatment`, `FinanceLedger`, `ProfitCard`, `RawPayloadToggle`, `Section`, `formatStoredDateTime`.
- Builders: `ledger.ts:buildLedgerView` (`LedgerNode`, `LedgerGroup`, `LedgerView`), `waterfall.ts:buildProfitWaterfall` (`WaterfallRow`, `ProfitWaterfall`), `item-rows.ts:buildItemCostRows` (`ItemReturnRow`, `ItemCostRow`), `shipment-timeline.ts:buildShipmentTimeline` (`ShipmentTimelineStep`), `shipment-timeline.ts:getShipmentException` (`ShipmentException`).

## Invariants

- Builders are pure functions (no I/O). Inputs: `buildLedgerView(tx: FinTransactionWithBreakdowns)`; `buildProfitWaterfall(summary: OrderFinanceSummary, profit: OrderProfit)`; `buildItemCostRows(order: Pick<OrderDetail, "items">, finance: Pick<OrderFinanceDetail, "profit" | "skuCosts" | "currentSkuCosts">)`, which also uses `ItemReturnState`.
- Builders also use `src/lib` helpers: `PROFIT_UNAVAILABLE_LABELS` (`waterfall.ts`, `item-rows.ts`), and `formatStoredAmount`, `formatGstRateInput`, `formatPaiseInput` (`item-rows.ts`).
- Money display goes through `src/lib/format.ts`.

## Side Effects

- `RawPayloadToggle` fetches `GET /api/orders/[orderId]/raw-payload`; `ItemReturnMark` and `ReturnTreatment` POST to `/api/order-cost-treatment`.

## Verification

- Run: `pnpm --filter @amazonxbaj/web test`
