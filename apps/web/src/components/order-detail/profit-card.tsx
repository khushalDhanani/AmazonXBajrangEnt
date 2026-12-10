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
    <Section title="Financial summary">
      {noTransactions ? (
        <p className="mb-3 rounded-md border bg-muted/40 px-3 py-2 text-caption text-muted-foreground">
          {finance.summary.status === "not_applicable"
            ? "Not applicable: the order was cancelled and Amazon posted no transactions."
            : "Pending: no Finances transactions synced yet (Amazon data can lag up to 48 hours)."}
        </p>
      ) : null}
      <dl className="divide-y divide-border/60">
        {rows.map((row) => {
          const isSubtotal = row.kind === "subtotal";
          const isResult = row.kind === "result";
          const isUnreconciled = row.kind === "unreconciled";
          return (
            <div
              key={row.label}
              className={`flex flex-wrap items-baseline justify-between gap-x-4 py-2 ${
                isSubtotal ? "bg-muted/30 px-2 -mx-2 rounded font-semibold" : ""
              } ${isResult ? "pt-3 font-semibold text-foreground" : ""} ${
                isUnreconciled ? "font-semibold text-status-danger-fg" : ""
              }`}
            >
              <dt className={isSubtotal || isResult ? "text-foreground" : "text-muted-foreground"}>
                {row.label}
                {row.note ? (
                  <span className="block text-caption font-normal text-muted-foreground">
                    {row.note}
                  </span>
                ) : null}
              </dt>
              <dd className="ml-auto whitespace-nowrap font-mono tabular-nums">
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
      <p className="mt-3 border-t pt-2.5 text-caption text-muted-foreground">
        Amazon figures come from the Finances API. COGS, packing and GST on costs are your own
        inputs.
      </p>
    </Section>
  );
}
