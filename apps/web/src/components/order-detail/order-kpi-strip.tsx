import type { OrderFinanceDetail } from "@amazonxbaj/db";
import { Badge } from "@/components/ui/badge";
import { PROFIT_UNAVAILABLE_LABELS } from "@/lib/finance-query";
import { formatStoredAmount } from "@/lib/format";
import { InfoTooltip } from "./info-tooltip";

function sumKnown(values: readonly (bigint | null)[]): bigint | null {
  const known = values.filter((v): v is bigint => v !== null);
  return known.length === 0 ? null : known.reduce((a, b) => a + b, 0n);
}

/**
 * Order overview: four primary financial summary cards:
 * Customer Paid, Amazon Fees, Estimated Settlement, and Estimated Profit.
 */
export function OrderKpiStrip({ finance }: { finance: OrderFinanceDetail }) {
  const { summary, profit } = finance;
  const currency = summary.currency ?? profit.currency ?? "INR";
  const noTransactions = finance.transactions.length === 0;
  const isDeferred = summary.status === "deferred";
  const isNotApplicable = summary.status === "not_applicable";

  const customerPaidMinor = sumKnown([summary.productChargesMinor, summary.taxMinor]);
  const amazonFeesMinor = summary.amazonFeesMinor;
  const settlementMinor = summary.netSettlementMinor;
  const profitMinor = profit.totalProfitMinor ?? profit.estimatedProfitMinor;

  const settlementTitle = isDeferred
    ? "Estimated Settlement"
    : noTransactions || isNotApplicable
      ? "Estimated Settlement"
      : "Finalized Settlement";

  const settlementBadge = isDeferred
    ? { label: "Estimated", variant: "warning" as const }
    : isNotApplicable
      ? { label: "N/A", variant: "neutral" as const }
      : noTransactions
        ? { label: "Pending", variant: "neutral" as const }
        : { label: "Finalized", variant: "success" as const };

  const settlementNote = isDeferred
    ? "Deferred until delivery"
    : isNotApplicable
      ? "Order cancelled"
      : noTransactions
        ? "Pending Finances sync (up to 48h)"
        : "Released by Amazon";

  const profitTitle = profit.totalProfitMinor !== null ? "Net Profit" : "Estimated Profit";

  const profitBadge =
    profit.totalProfitMinor !== null
      ? { label: "Finalized", variant: "success" as const }
      : profit.estimatedProfitMinor !== null
        ? { label: "Estimated", variant: "warning" as const }
        : { label: "Pending", variant: "neutral" as const };

  const profitNote =
    profit.totalProfitMinor !== null
      ? "After Amazon & seller costs"
      : profit.estimatedProfitMinor !== null
        ? "Based on deferred settlement"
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

  const feesTone =
    amazonFeesMinor !== null && amazonFeesMinor < 0n ? "text-status-danger-fg" : "text-foreground";

  const cards = [
    {
      label: "Customer Paid",
      tooltip: "Total product charges plus tax paid by the customer, from the Finances API.",
      value:
        customerPaidMinor !== null
          ? formatStoredAmount(customerPaidMinor, currency)
          : noTransactions
            ? "Pending"
            : "—",
      note: "Product charges + tax",
      tone: "text-foreground",
      badge: null,
    },
    {
      label: "Amazon Fees",
      tooltip: "Referral, closing, shipping, and weight-handling fees deducted by Amazon.",
      value:
        amazonFeesMinor !== null
          ? formatStoredAmount(amazonFeesMinor, currency)
          : noTransactions
            ? "Pending"
            : "—",
      note: "Commission, shipping & closing fees",
      tone: feesTone,
      badge: null,
    },
    {
      label: settlementTitle,
      tooltip:
        "Net payout from Amazon after deducting fees, promotions, and TCS. Deferred settlements finalize after delivery.",
      value:
        settlementMinor !== null
          ? formatStoredAmount(settlementMinor, currency)
          : noTransactions
            ? "Pending"
            : "—",
      note: settlementNote,
      tone: "text-foreground",
      badge: settlementBadge,
    },
    {
      label: profitTitle,
      tooltip:
        "Settlement minus COGS, packing, input GST, and net GST payable, plus claimable TCS.",
      value: profitMinor !== null ? formatStoredAmount(profitMinor, currency) : "—",
      note: profitNote,
      tone: profitTone,
      badge: profitBadge,
    },
  ];

  return (
    <section aria-label="Order overview" className="space-y-2.5">
      <h2 className="text-lead font-semibold text-foreground">Order overview</h2>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((card) => (
          <div
            key={card.label}
            className="flex flex-col justify-between rounded-xl border bg-card p-4 shadow-xs space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <span className="text-caption font-medium text-muted-foreground">{card.label}</span>
                <InfoTooltip label={`About ${card.label}`} text={card.tooltip} />
              </div>
              {card.badge ? (
                <Badge variant={card.badge.variant} className="text-caption font-medium">
                  {card.badge.label}
                </Badge>
              ) : null}
            </div>
            <div className={`text-2xl font-semibold tabular-nums tracking-tight ${card.tone}`}>
              {card.value}
            </div>
            <div className="text-caption text-muted-foreground">{card.note}</div>
          </div>
        ))}
      </div>
    </section>
  );
}
