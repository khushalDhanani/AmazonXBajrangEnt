import type { OrderFinanceDetail } from "@amazonxbaj/db";
import { Badge } from "@/components/ui/badge";
import { PROFIT_UNAVAILABLE_LABELS } from "@/lib/finance-query";
import { formatStoredAmount } from "@/lib/format";
import { InfoTooltip } from "./info-tooltip";

function sumKnown(values: readonly (bigint | null)[]): bigint | null {
  const known = values.filter((v): v is bigint => v !== null);
  return known.length === 0 ? null : known.reduce((a, b) => a + b, 0n);
}

function isAllReconciled(finance: OrderFinanceDetail): boolean {
  if (finance.transactions.length === 0 || finance.reconciliations.length === 0) return false;
  return finance.reconciliations.every((rec) => {
    const diffs = [rec.summaryDifferenceMinor, rec.itemDifferenceMinor].filter(
      (v): v is bigint => v !== null,
    );
    return diffs.length > 0 && diffs.every((v) => v === 0n);
  });
}

interface KpiCard {
  label: string;
  tooltip: string;
  value: string;
  note: string;
  tone: string;
  badge: { label: string; variant: "success" | "warning" | "neutral" } | null;
}

/**
 * Order overview: financial KPI cards supported by actual order and finance data.
 * Distinguishes estimated/deferred settlement from finalized/reconciled settlement and profit.
 */
export function OrderKpiStrip({ finance }: { finance: OrderFinanceDetail }) {
  const { summary, profit } = finance;
  const currency = summary.currency ?? profit.currency ?? "INR";
  const noTransactions = finance.transactions.length === 0;
  const isDeferred = summary.status === "deferred";
  const isNotApplicable = summary.status === "not_applicable";
  const reconciled = isAllReconciled(finance);

  const customerPaidMinor = sumKnown([summary.productChargesMinor, summary.taxMinor]);
  const amazonFeesMinor = summary.amazonFeesMinor;
  const promoMinor = summary.promoRebatesMinor;
  const settlementMinor = summary.netSettlementMinor;
  const profitMinor = profit.totalProfitMinor ?? profit.estimatedProfitMinor;

  const settlementBadge = isDeferred
    ? { label: "Deferred", variant: "warning" as const }
    : isNotApplicable
      ? { label: "N/A", variant: "neutral" as const }
      : noTransactions
        ? { label: "Pending", variant: "neutral" as const }
        : reconciled
          ? { label: "Reconciled", variant: "success" as const }
          : { label: "Released", variant: "success" as const };

  const settlementNote = isDeferred
    ? "Held until delivery (not a loss)"
    : isNotApplicable
      ? "Order cancelled"
      : noTransactions
        ? "Pending sync (up to 48h)"
        : reconciled
          ? "Reconciled with breakdown lines"
          : "Released by Amazon";

  const profitTitle = profit.totalProfitMinor !== null ? "Realized Profit" : "Estimated Profit";
  const profitBadge =
    profit.totalProfitMinor !== null
      ? { label: "Realized", variant: "success" as const }
      : profit.estimatedProfitMinor !== null
        ? { label: "Estimated", variant: "warning" as const }
        : { label: "Pending", variant: "neutral" as const };

  const profitNote =
    profit.totalProfitMinor !== null
      ? "Finalized after Amazon & seller costs"
      : profit.estimatedProfitMinor !== null
        ? "Assumes deferred settlement releases"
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

  const cards: KpiCard[] = [
    {
      label: "Customer Payment",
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
      tone:
        amazonFeesMinor !== null && amazonFeesMinor < 0n
          ? "text-status-danger-fg"
          : "text-foreground",
      badge: null,
    },
  ];

  if (promoMinor !== null) {
    cards.push({
      label: "Promotions",
      tooltip: "Promotional rebates or discounts funded/deducted in the Finances API.",
      value: formatStoredAmount(promoMinor, currency),
      note: "Promotional rebates",
      tone: promoMinor < 0n ? "text-status-danger-fg" : "text-foreground",
      badge: null,
    });
  }

  cards.push(
    {
      label: "Amazon Settlement",
      tooltip:
        "Net cash payout from Amazon after fees, promotions, and TCS. Deferred settlements are held until delivery and are not losses.",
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
      label: "COGS",
      tooltip: "Cost of goods sold from your SKU cost inputs at the time of purchase.",
      value:
        profit.totalCogsMinor !== null
          ? formatStoredAmount(-profit.totalCogsMinor, currency)
          : "Not set",
      note: profit.totalCogsMinor !== null ? "Your SKU cost input" : "Set SKU cost below",
      tone: profit.totalCogsMinor !== null ? "text-foreground" : "text-status-warning-fg",
      badge: null,
    },
    {
      label: "Packing Costs",
      tooltip: "Packaging cost per unit from your SKU cost inputs.",
      value:
        profit.totalPackingMinor !== null
          ? formatStoredAmount(-profit.totalPackingMinor, currency)
          : "Not set",
      note: profit.totalPackingMinor !== null ? "Your packing input" : "Set packing cost below",
      tone: profit.totalPackingMinor !== null ? "text-foreground" : "text-status-warning-fg",
      badge: null,
    },
  );

  if (profit.netGstPayableMinor !== null) {
    cards.push({
      label: "GST Impact",
      tooltip:
        "Net GST payable (output GST collected minus input GST on your costs and Amazon fee GST). Negative values indicate input tax credit carried forward.",
      value: formatStoredAmount(-profit.netGstPayableMinor, currency),
      note: profit.netGstPayableMinor < 0n ? "Input credit carried forward" : "Net GST payable",
      tone: "text-foreground",
      badge: null,
    });
  }

  cards.push({
    label: profitTitle,
    tooltip:
      "Amazon settlement minus COGS, packing, input GST, and net GST payable, plus claimable TCS.",
    value: profitMinor !== null ? formatStoredAmount(profitMinor, currency) : "—",
    note: profitNote,
    tone: profitTone,
    badge: profitBadge,
  });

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
            <div className={`text-heading font-semibold tabular-nums tracking-tight ${card.tone}`}>
              {card.value}
            </div>
            <div className="text-caption text-muted-foreground">{card.note}</div>
          </div>
        ))}
      </div>
    </section>
  );
}
