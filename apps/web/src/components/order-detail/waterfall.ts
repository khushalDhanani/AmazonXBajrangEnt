import type { OrderFinanceSummary, OrderProfit } from "@amazonxbaj/db";
import { PROFIT_UNAVAILABLE_LABELS } from "@/lib/finance-query";

export interface WaterfallRow {
  label: string;
  amountMinor: bigint | null;
  /** Explains a missing or partial figure. */
  note: string | null;
  kind: "step" | "subtotal" | "unreconciled" | "cost" | "result";
}

export interface ProfitWaterfall {
  currency: string;
  rows: WaterfallRow[];
}

function sumKnown(values: readonly (bigint | null)[]): bigint | null {
  const known = values.filter((value): value is bigint => value !== null);
  return known.length === 0 ? null : known.reduce((a, b) => a + b, 0n);
}

/**
 * The order's money in calculation order, each figure once: what the customer paid, Amazon's
 * deductions, Amazon's settlement, the seller's costs, net GST payable and the TCS add-back, then profit (or a labelled estimate while
 * the settlement is deferred). Steps that do not add up to Amazon's settlement total get an
 * "Unreconciled" row instead of being hidden. Costs are shown as negative amounts.
 */
export function buildProfitWaterfall(
  summary: OrderFinanceSummary,
  profit: OrderProfit,
): ProfitWaterfall {
  const missing = [
    summary.productChargesMinor === null ? "product charges" : null,
    summary.taxMinor === null ? "tax" : null,
  ].filter((value): value is string => value !== null);
  const customerPaid = sumKnown([summary.productChargesMinor, summary.taxMinor]);

  const steps: WaterfallRow[] = [
    {
      label: "Customer paid (product charges + tax)",
      amountMinor: customerPaid,
      note:
        customerPaid !== null && missing.length > 0
          ? `Amazon reported no ${missing.join(" or ")} lines`
          : null,
      kind: "step",
    },
    { label: "Amazon fees", amountMinor: summary.amazonFeesMinor, note: null, kind: "step" },
  ];
  if (summary.promoRebatesMinor !== null) {
    steps.push({
      label: "Promotions",
      amountMinor: summary.promoRebatesMinor,
      note: null,
      kind: "step",
    });
  }
  steps.push({ label: "TCS", amountMinor: summary.tcsMinor, note: null, kind: "step" });
  if (summary.otherChargesMinor !== null) {
    steps.push({
      label: "Other order-level charges",
      amountMinor: summary.otherChargesMinor,
      note: summary.otherLines.map((line) => line.breakdownType).join(", ") || null,
      kind: "step",
    });
  }

  const rows: WaterfallRow[] = [...steps];
  rows.push({
    label: summary.status === "deferred" ? "Amazon settlement (deferred)" : "Amazon settlement",
    amountMinor: summary.netSettlementMinor,
    note: null,
    kind: "subtotal",
  });

  const stepTotal = sumKnown(steps.map((step) => step.amountMinor));
  if (summary.netSettlementMinor !== null && stepTotal !== null) {
    const difference = summary.netSettlementMinor - stepTotal;
    if (difference !== 0n) {
      rows.push({
        label: "Unreconciled",
        amountMinor: difference,
        note: "Amazon's settlement total minus the steps above",
        kind: "unreconciled",
      });
    }
  }

  const negate = (value: bigint | null) => (value === null ? null : -value);
  rows.push(
    { label: "COGS", amountMinor: negate(profit.totalCogsMinor), note: null, kind: "cost" },
    { label: "Packing", amountMinor: negate(profit.totalPackingMinor), note: null, kind: "cost" },
    { label: "GST on costs", amountMinor: negate(profit.totalGstMinor), note: null, kind: "cost" },
    {
      label: "Net GST payable",
      amountMinor: negate(profit.netGstPayableMinor),
      note:
        profit.netGstPayableMinor !== null && profit.netGstPayableMinor < 0n
          ? "Input GST exceeds output GST: carried forward, not refunded"
          : null,
      kind: "cost",
    },
    {
      label: "TCS added back (claimable)",
      amountMinor: negate(profit.tcsMinor),
      note: null,
      kind: "cost",
    },
  );

  if (profit.totalProfitMinor !== null) {
    rows.push({
      label: "Profit",
      amountMinor: profit.totalProfitMinor,
      note: null,
      kind: "result",
    });
  } else if (profit.estimatedProfitMinor !== null) {
    rows.push({
      label: "Estimate: settlement deferred until delivery",
      amountMinor: profit.estimatedProfitMinor,
      note: null,
      kind: "result",
    });
  } else {
    rows.push({
      label: "Profit",
      amountMinor: null,
      note: profit.reason === null ? null : PROFIT_UNAVAILABLE_LABELS[profit.reason],
      kind: "result",
    });
  }

  return { currency: summary.currency ?? profit.currency ?? "INR", rows };
}
