import type {
  ItemReturnState,
  OrderDetail,
  OrderFinanceDetail,
  ProfitUnavailableReason,
  ReturnCostTreatment,
} from "@amazonxbaj/db";
import { PROFIT_UNAVAILABLE_LABELS } from "@/lib/finance-query";
import { formatStoredAmount } from "@/lib/format";
import { formatGstRateInput, formatPaiseInput } from "@/lib/inr-input";

type GstMode = "inclusive" | "exclusive";

/** A returned item's state for the per-item recovered/lost controls. */
export interface ItemReturnRow {
  amazonOrderItemId: string;
  ordered: number | null;
  returned: number | null;
  /** Where the returned count comes from. */
  source: "report" | "seller" | "order_mark" | "unknown";
  /** True when the reports give no count, so the seller enters one. */
  needsCount: boolean;
  treatment: ReturnCostTreatment | null;
  hasItemMark: boolean;
  needsMark: boolean;
  sellerCount: number | null;
}

/** One row of the merged items and costs table. Display values are preformatted on the server. */
export interface ItemCostRow {
  key: string;
  title: string | null;
  orderSku: string | null;
  orderAsin: string | null;
  quantity: number | null;
  unitPrice: string;
  /** This SKU's profit, on its first row only (null on later rows of the same SKU). */
  profit: string | null;
  /** Present when some of this item came back (or the count is unknown). */
  returnState: ItemReturnRow | null;
  /** Per-unit costs in force when the order was bought, or "Not set". */
  cogs: string;
  packing: string;
  gst: string;
  /** Why this SKU has no profit when a seller input is the cause (e.g. "COGS not set"). */
  costNote: string | null;
  /** SKU/ASIN disagreement with the Finances API; the Finances values show only then. */
  issue: string | null;
  financeSku: string | null;
  financeAsin: string | null;
  /** Costs are saved per SKU: only the first row with a SKU edits them. */
  editsCosts: boolean;
  /** The SKU's current costs (what a save replaces), which seed the form. */
  cogsInput: string;
  packingInput: string;
  gstRateInput: string;
  gstMode: GstMode | null;
}

const COST_NOTE_REASONS: ReadonlySet<ProfitUnavailableReason> = new Set([
  "cogs_not_set",
  "packing_not_set",
  "gst_rate_not_set",
  "gst_mode_not_set",
  "currency_mismatch",
]);

const NOT_SET = "Not set";

/**
 * Rows for every Orders API item, then every Finances-only product, paired with its product
 * check by order item ID (never by array position).
 */
function returnRow(state: ItemReturnState | undefined): ItemReturnRow | null {
  if (!state || state.amazonOrderItemId === null || state.reportedQuantity === 0) return null;
  const sellerCount = state.itemTreatment?.returnedQuantity ?? null;
  return {
    amazonOrderItemId: state.amazonOrderItemId,
    ordered: state.quantityOrdered,
    returned: state.returnedQuantity,
    source:
      state.reportedQuantity !== null
        ? "report"
        : sellerCount !== null
          ? "seller"
          : state.returnedQuantity !== null
            ? "order_mark"
            : "unknown",
    needsCount: state.reportedQuantity === null,
    treatment: state.treatment,
    hasItemMark: state.itemTreatment !== null,
    needsMark: state.needsMark,
    sellerCount,
  };
}

export function buildItemCostRows(
  order: Pick<OrderDetail, "items">,
  finance: Pick<OrderFinanceDetail, "profit" | "skuCosts" | "currentSkuCosts">,
): ItemCostRow[] {
  const skusWithForm = new Set<string>();
  return finance.profit.productChecks.map((check, index) => {
    const item = order.items.find((row) => row.id === check.orderItemId);
    const sku = check.orderSku;
    const cost = sku === null ? undefined : finance.skuCosts.get(sku);
    const current = sku === null ? undefined : finance.currentSkuCosts.get(sku);
    const editsCosts = sku !== null && !skusWithForm.has(sku);
    if (sku !== null) skusWithForm.add(sku);
    const skuRow = finance.profit.skus.find((row) => row.sku === sku);
    const reason = skuRow?.reason ?? null;
    const currentMode =
      current?.gstMode === "inclusive" || current?.gstMode === "exclusive" ? current.gstMode : null;
    const gstMode =
      cost?.gstMode === "inclusive" || cost?.gstMode === "exclusive" ? cost.gstMode : null;
    const money = (value: bigint | null | undefined) =>
      value === null || value === undefined || !cost
        ? NOT_SET
        : formatStoredAmount(value, cost.currency);
    return {
      key: check.orderItemId ?? `finance-${index}`,
      title: item?.title ?? null,
      orderSku: sku,
      orderAsin: check.orderAsin,
      quantity: item?.quantityOrdered ?? null,
      profit:
        !editsCosts || !skuRow
          ? null
          : skuRow.profitMinor !== null
            ? formatStoredAmount(skuRow.profitMinor, finance.profit.currency ?? "INR")
            : skuRow.reason !== null
              ? PROFIT_UNAVAILABLE_LABELS[skuRow.reason]
              : NOT_SET,
      returnState: returnRow(
        finance.profit.itemReturns.find((state) => state.orderItemId === check.orderItemId),
      ),
      unitPrice: item ? formatStoredAmount(item.unitPriceMinor, item.currency) : "—",
      cogs: money(cost?.cogsMinor),
      packing: money(cost?.packagingMinor),
      gst:
        cost?.gstRateBp == null || gstMode === null
          ? NOT_SET
          : `${formatGstRateInput(cost.gstRateBp)}% ${gstMode}`,
      costNote:
        reason !== null && COST_NOTE_REASONS.has(reason) ? PROFIT_UNAVAILABLE_LABELS[reason] : null,
      issue: check.issue,
      financeSku: check.financeSku,
      financeAsin: check.financeAsin,
      editsCosts,
      cogsInput: formatPaiseInput(current?.cogsMinor ?? null),
      packingInput: formatPaiseInput(current?.packagingMinor ?? null),
      gstRateInput: formatGstRateInput(current?.gstRateBp ?? null),
      gstMode: currentMode,
    };
  });
}
