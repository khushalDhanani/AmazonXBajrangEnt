import type { OrderFinanceDetail } from "@amazonxbaj/db";
import { Badge } from "@/components/ui/badge";
import { formatStoredAmount } from "@/lib/format";
import { InfoTooltip } from "./info-tooltip";
import { Section } from "./section";
import { buildProfitWaterfall } from "./waterfall";

const ROW_TOOLTIPS: Record<string, string> = {
  TCS: "Tax Collected at Source (1% on net taxable value) deducted by Amazon and claimable in your GST return.",
  "GST on costs": "Input GST paid on your COGS and packing costs.",
  "Net GST payable":
    "Output GST on the sale minus input GST credits (from your costs and Amazon fee GST). Negative means credit carried forward.",
  "TCS added back (claimable)":
    "TCS deducted from settlement is claimable as an electronic cash ledger credit, so it is added back to profit.",
  Unreconciled:
    "Difference between Amazon's reported transaction total and the sum of extracted breakdown lines.",
};

interface GroupItem {
  label: string;
  amountMinor: bigint;
  note?: string | null;
}

function ExpandableGroup({
  title,
  items,
  currency,
}: {
  title: string;
  items: GroupItem[];
  currency: string;
}) {
  if (items.length === 0) return null;
  return (
    <details className="rounded-lg border bg-muted/20 px-3 py-2">
      <summary className="flex cursor-pointer items-center justify-between text-caption font-medium text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        <span>{title}</span>
        <span className="text-muted-foreground">{items.length} items</span>
      </summary>
      <dl className="mt-2 space-y-1.5 border-t pt-2 text-caption">
        {items.map((item) => (
          <div key={item.label} className="flex items-baseline justify-between gap-3">
            <dt className="text-muted-foreground">
              {item.label}
              {item.note ? (
                <span className="block text-muted-foreground/80">{item.note}</span>
              ) : null}
            </dt>
            <dd className="whitespace-nowrap font-mono tabular-nums text-foreground">
              {formatStoredAmount(item.amountMinor, currency)}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

/**
 * Financial summary: authoritative profit waterfall from customer payment to net profit,
 * settlement vs. profit distinction, and expandable detail groups.
 */
export function ProfitCard({ finance }: { finance: OrderFinanceDetail }) {
  const { summary, profit } = finance;
  const waterfall = buildProfitWaterfall(summary, profit);
  const noTransactions = finance.transactions.length === 0;
  const isDeferred = summary.status === "deferred";
  const rows = noTransactions
    ? waterfall.rows.filter((row) => row.kind === "cost" || row.kind === "result")
    : waterfall.rows;
  const { currency } = waterfall;

  const revenueItems: GroupItem[] = [];
  if (summary.productChargesMinor !== null) {
    revenueItems.push({ label: "Product charges", amountMinor: summary.productChargesMinor });
  }
  if (summary.taxMinor !== null) {
    revenueItems.push({ label: "Product tax", amountMinor: summary.taxMinor });
  }
  if (summary.promoRebatesMinor !== null) {
    revenueItems.push({ label: "Discounts & promotions", amountMinor: summary.promoRebatesMinor });
  }

  const deductionItems: GroupItem[] = [
    ...summary.feeLines.map((line) => ({
      label: line.breakdownType,
      amountMinor: line.amountMinor,
    })),
    ...summary.otherLines.map((line) => ({
      label: line.breakdownType,
      amountMinor: line.amountMinor,
    })),
  ];

  const sellerCostItems: GroupItem[] = [];
  if (profit.totalCogsMinor !== null) {
    sellerCostItems.push({ label: "COGS", amountMinor: -profit.totalCogsMinor });
  }
  if (profit.totalPackingMinor !== null) {
    sellerCostItems.push({ label: "Packing", amountMinor: -profit.totalPackingMinor });
  }

  const taxItems: GroupItem[] = [];
  if (profit.totalGstMinor !== null) {
    taxItems.push({ label: "GST on costs", amountMinor: -profit.totalGstMinor });
  }
  if (profit.netGstPayableMinor !== null) {
    taxItems.push({
      label: "Net GST payable",
      amountMinor: -profit.netGstPayableMinor,
      note: profit.netGstPayableMinor < 0n ? "Input GST exceeds output GST: carried forward" : null,
    });
  }
  if (summary.tcsMinor !== null) {
    taxItems.push({ label: "TCS collected", amountMinor: summary.tcsMinor });
  }
  if (profit.tcsMinor !== null) {
    taxItems.push({ label: "TCS credit (added back)", amountMinor: -profit.tcsMinor });
  }

  return (
    <Section title="Financial summary">
      <div className="space-y-4">
        {noTransactions ? (
          <p className="rounded-md border bg-muted/40 px-3 py-2 text-caption text-muted-foreground">
            {summary.status === "not_applicable"
              ? "Not applicable: the order was cancelled and Amazon posted no transactions."
              : "Pending: no Finances transactions synced yet (Amazon data can lag up to 48 hours)."}
          </p>
        ) : null}

        {isDeferred ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-warning-border bg-status-warning-bg px-3 py-2 text-caption text-status-warning-fg">
            <span>
              <strong>Deferred settlement:</strong> Cash payout is held by Amazon until delivery.
              This is not a loss — estimated profit assumes this settlement releases.
            </span>
            <Badge variant="warning">Estimated</Badge>
          </div>
        ) : null}

        <dl className="divide-y divide-border/60">
          {rows.map((row) => {
            const isSubtotal = row.kind === "subtotal";
            const isResult = row.kind === "result";
            const isUnreconciled = row.kind === "unreconciled";
            const tooltip = ROW_TOOLTIPS[row.label];
            const amountTone =
              isResult && row.amountMinor !== null
                ? row.amountMinor > 0n
                  ? "text-status-success-fg"
                  : row.amountMinor < 0n
                    ? "text-status-danger-fg"
                    : "text-foreground"
                : "";
            return (
              <div
                key={row.label}
                className={`flex flex-wrap items-baseline justify-between gap-x-4 py-2 ${
                  isSubtotal ? "bg-muted/30 px-2 -mx-2 rounded font-semibold" : ""
                } ${isResult ? "pt-3 font-semibold text-foreground" : ""} ${
                  isUnreconciled ? "font-semibold text-status-danger-fg" : ""
                }`}
              >
                <dt
                  className={isSubtotal || isResult ? "text-foreground" : "text-muted-foreground"}
                >
                  <span className="inline-flex items-center gap-1">
                    {row.label}
                    {tooltip ? <InfoTooltip label={`About ${row.label}`} text={tooltip} /> : null}
                  </span>
                  {row.note ? (
                    <span className="block text-caption font-normal text-muted-foreground">
                      {row.note}
                    </span>
                  ) : null}
                </dt>
                <dd className={`ml-auto whitespace-nowrap font-mono tabular-nums ${amountTone}`}>
                  {row.amountMinor === null && isResult && row.note ? (
                    <span className="font-sans font-normal text-muted-foreground">{row.note}</span>
                  ) : (
                    formatStoredAmount(row.amountMinor, currency)
                  )}
                </dd>
              </div>
            );
          })}
        </dl>

        {(revenueItems.length > 0 ||
          deductionItems.length > 0 ||
          sellerCostItems.length > 0 ||
          taxItems.length > 0) && (
          <div className="space-y-2 border-t pt-3">
            <div className="text-caption font-medium text-muted-foreground">
              Detailed financial groups
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <ExpandableGroup title="Revenue" items={revenueItems} currency={currency} />
              <ExpandableGroup
                title="Amazon deductions"
                items={deductionItems}
                currency={currency}
              />
              <ExpandableGroup title="Seller costs" items={sellerCostItems} currency={currency} />
              <ExpandableGroup title="GST and tax" items={taxItems} currency={currency} />
            </div>
          </div>
        )}

        <p className="border-t pt-2.5 text-caption text-muted-foreground">
          Amazon figures come from the Finances API (v2024-06-19). COGS, packing, and GST on costs
          use your SKU cost version active at the order purchase time.
        </p>
      </div>
    </Section>
  );
}
