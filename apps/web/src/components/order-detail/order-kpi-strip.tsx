import type { OrderFinanceDetail } from "@amazonxbaj/db";
import { PROFIT_UNAVAILABLE_LABELS } from "@/lib/finance-query";
import { formatStoredAmount } from "@/lib/format";

function sumKnown(values: readonly (bigint | null)[]): bigint | null {
  const known = values.filter((v): v is bigint => v !== null);
  return known.length === 0 ? null : known.reduce((a, b) => a + b, 0n);
}

/**
 * Executive 4-card KPI strip answering:
 * - How much did the customer pay?
 * - How much will Amazon settle?
 * - What are the seller's input costs?
 * - What is the estimated actual profit?
 */
export function OrderKpiStrip({ finance }: { finance: OrderFinanceDetail }) {
  const { summary, profit } = finance;
  const currency = summary.currency ?? profit.currency ?? "INR";

  const customerPaidMinor = sumKnown([summary.productChargesMinor, summary.taxMinor]);
  const settlementMinor = summary.netSettlementMinor;
  const sellerCostsMinor = sumKnown([
    profit.totalCogsMinor,
    profit.totalPackingMinor,
    profit.totalGstMinor,
  ]);
  const profitMinor = profit.totalProfitMinor ?? profit.estimatedProfitMinor;

  const settlementNote =
    summary.status === "deferred"
      ? "Deferred until delivery"
      : summary.status === "not_applicable"
        ? "Not applicable"
        : finance.transactions.length === 0
          ? "Pending sync (up to 48h)"
          : "Released";

  const profitNote =
    profit.totalProfitMinor !== null
      ? "Estimated net profit"
      : profit.estimatedProfitMinor !== null
        ? "Estimate (settlement deferred)"
        : profit.reason
          ? PROFIT_UNAVAILABLE_LABELS[profit.reason]
          : "Unavailable";

  const profitTone =
    profitMinor === null
      ? "text-muted-foreground"
      : profitMinor > 0n
        ? "text-status-success-fg"
        : profitMinor < 0n
          ? "text-status-danger-fg"
          : "text-foreground";

  const cards = [
    {
      label: "Customer paid",
      value:
        customerPaidMinor !== null
          ? formatStoredAmount(customerPaidMinor, currency)
          : finance.transactions.length === 0
            ? "Pending"
            : "—",
      note: "Product charges + tax",
      tone: "text-foreground",
    },
    {
      label: "Amazon settlement",
      value:
        settlementMinor !== null
          ? formatStoredAmount(settlementMinor, currency)
          : finance.transactions.length === 0
            ? "Pending"
            : "—",
      note: settlementNote,
      tone: "text-foreground",
    },
    {
      label: "Seller costs",
      value: sellerCostsMinor !== null ? formatStoredAmount(sellerCostsMinor, currency) : "Not set",
      note: "COGS + packing + input GST",
      tone: "text-foreground",
    },
    {
      label: "Estimated profit",
      value: profitMinor !== null ? formatStoredAmount(profitMinor, currency) : "—",
      note: profitNote,
      tone: profitTone,
    },
  ];

  return (
    <section aria-label="Order financial summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {cards.map((card) => (
        <div key={card.label} className="rounded-lg border bg-card p-3.5 sm:p-4 space-y-1">
          <div className="text-caption font-medium text-muted-foreground">{card.label}</div>
          <div className={`text-title font-semibold tabular-nums tracking-tight ${card.tone}`}>
            {card.value}
          </div>
          <div className="text-caption text-muted-foreground">{card.note}</div>
        </div>
      ))}
    </section>
  );
}
