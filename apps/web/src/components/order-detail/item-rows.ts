import type { OrderDetail, OrderFinanceDetail, ProfitUnavailableReason } from "@amazonxbaj/db";
import { PROFIT_UNAVAILABLE_LABELS } from "@/lib/finance-query";
import { formatStoredAmount } from "@/lib/format";
import { formatGstRateInput, formatPaiseInput } from "@/lib/inr-input";

type GstMode = "inclusive" | "exclusive";

/** One row of the merged items and costs table. Display values are preformatted on the server. */
export interface ItemCostRow {
  key: string;
  title: string | null;
  orderSku: string | null;
  orderAsin: string | null;
  quantity: number | null;
  unitPrice: string;
  /** Per-unit seller inputs, or "Not set". */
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
export function buildItemCostRows(
  order: Pick<OrderDetail, "items">,
  finance: Pick<OrderFinanceDetail, "profit" | "skuCosts">,
): ItemCostRow[] {
  const skusWithForm = new Set<string>();
  return finance.profit.productChecks.map((check, index) => {
    const item = order.items.find((row) => row.id === check.orderItemId);
    const sku = check.orderSku;
    const cost = sku === null ? undefined : finance.skuCosts.get(sku);
    const editsCosts = sku !== null && !skusWithForm.has(sku);
    if (sku !== null) skusWithForm.add(sku);
    const reason = finance.profit.skus.find((row) => row.sku === sku)?.reason ?? null;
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
      cogsInput: formatPaiseInput(cost?.cogsMinor ?? null),
      packingInput: formatPaiseInput(cost?.packagingMinor ?? null),
      gstRateInput: formatGstRateInput(cost?.gstRateBp ?? null),
      gstMode,
    };
  });
}
