import type { OrderFinanceDetail } from "@amazonxbaj/db";
import { formatStoredAmount } from "@/lib/format";
import { Section } from "./section";
import { buildProfitWaterfall } from "./waterfall";

/** One waterfall from what the customer paid to profit, each figure once. */
export function ProfitCard({ finance }: { finance: OrderFinanceDetail }) {
  const waterfall = buildProfitWaterfall(finance.summary, finance.profit);
  const noTransactions = finance.transactions.length === 0;
  // Without transactions there are no Amazon figures: show only the seller's costs and result.
  const rows = noTransactions
    ? waterfall.rows.filter((row) => row.kind === "cost" || row.kind === "result")
    : waterfall.rows;
  const { currency } = waterfall;
  return (
    <Section title="Profit">
      {noTransactions ? (
        <p className="mb-2 text-muted-foreground">
          {finance.summary.status === "not_applicable"
            ? "Not applicable: the order was cancelled and Amazon posted no transactions."
            : "Pending: no Finances transactions synced yet (Amazon data can lag up to 48 hours)."}
        </p>
      ) : null}
      <dl className="grid gap-1">
        {rows.map((row) => (
          <div
            key={row.label}
            className={`flex flex-wrap items-baseline justify-between gap-x-3 ${
              row.kind === "subtotal" || row.kind === "result" ? "border-t pt-1 font-semibold" : ""
            } ${row.kind === "unreconciled" ? "font-semibold text-status-danger-fg" : ""}`}
          >
            <dt>
              {row.label}
              {row.note ? (
                <span className="block text-caption font-normal text-muted-foreground">
                  {row.note}
                </span>
              ) : null}
            </dt>
            <dd className="ml-auto whitespace-nowrap">
              {row.amountMinor === null && row.kind === "result" && row.note ? (
                <span className="font-normal text-muted-foreground">{row.note}</span>
              ) : (
                formatStoredAmount(row.amountMinor, currency)
              )}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-caption text-muted-foreground">
        Amazon figures come from the Finances API. COGS, packing and GST on costs are your own
        inputs.
      </p>
    </Section>
  );
}
