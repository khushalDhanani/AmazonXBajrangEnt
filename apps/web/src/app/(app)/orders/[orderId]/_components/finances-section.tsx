import type {
  FinTransactionWithBreakdowns,
  OrderFinanceDetail,
  TransactionReconciliation,
} from "@amazonxbaj/db";
import { formatStoredAmount, formatText } from "@/lib/format";
import { Fields, formatStoredDateTime, NoRows, Section } from "./section";

type BreakdownLine = FinTransactionWithBreakdowns["breakdownLines"][number];

function LineTree({
  lines,
  childrenOf,
}: {
  lines: readonly BreakdownLine[];
  childrenOf: ReadonlyMap<string, BreakdownLine[]>;
}) {
  return (
    <ul className="space-y-1 border-l pl-3">
      {lines.map((line) => {
        const children = childrenOf.get(line.id) ?? [];
        return (
          <li key={line.id}>
            <div className="flex justify-between gap-3">
              <span className="font-mono text-caption break-all">{line.breakdownType}</span>
              <span className="font-medium whitespace-nowrap">
                {formatStoredAmount(line.amountMinor, line.currency)}
              </span>
            </div>
            {children.length > 0 ? <LineTree lines={children} childrenOf={childrenOf} /> : null}
          </li>
        );
      })}
    </ul>
  );
}

function Difference({ value, currency }: { value: bigint | null; currency: string }) {
  const mismatch = value !== null && value !== 0n;
  return (
    <span className={mismatch ? "font-semibold text-status-danger-fg" : ""}>
      {formatStoredAmount(value, currency)}
      {mismatch ? " (does not match)" : ""}
    </span>
  );
}

/** Every breakdown line of one transaction, nested as Amazon returned it. No SKU is shown. */
function TransactionLines({
  tx,
  reconciliation,
  superseded,
}: {
  tx: FinTransactionWithBreakdowns;
  reconciliation: TransactionReconciliation | undefined;
  /** Excluded from net and profit (see `supersededFinTransactionIds`). */
  superseded: boolean;
}) {
  const childrenOf = new Map<string, BreakdownLine[]>();
  for (const line of tx.breakdownLines) {
    if (line.parentId === null) continue;
    const list = childrenOf.get(line.parentId);
    if (list) list.push(line);
    else childrenOf.set(line.parentId, [line]);
  }
  const roots = tx.breakdownLines.filter((line) => line.parentId === null);
  const summaryRoots = roots.filter((line) => line.path.startsWith("breakdowns/"));
  const itemGroups = new Map<string, BreakdownLine[]>();
  for (const line of roots) {
    const match = /^items\/(\d+)\//.exec(line.path);
    if (!match?.[1]) continue;
    const list = itemGroups.get(match[1]);
    if (list) list.push(line);
    else itemGroups.set(match[1], [line]);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium">
          {tx.transactionType} · {formatText(tx.transactionStatus)}
          {superseded ? " (superseded)" : ""}
        </p>
        <p className="font-semibold">
          Amazon total {formatStoredAmount(tx.totalAmountMinor, tx.currency)}
        </p>
      </div>
      <p className="text-caption text-muted-foreground">
        {formatStoredDateTime(tx.postedDate)} ·{" "}
        <span className="font-mono">{tx.transactionId}</span>
        {tx.description ? ` · ${tx.description}` : ""}
      </p>
      {summaryRoots.length > 0 ? (
        <div>
          <p className="text-caption font-medium text-muted-foreground">Transaction breakdowns</p>
          <LineTree lines={summaryRoots} childrenOf={childrenOf} />
        </div>
      ) : null}
      {[...itemGroups.entries()].map(([index, lines]) => (
        <div key={index}>
          <p className="text-caption font-medium text-muted-foreground">
            Item {Number(index) + 1} breakdowns
          </p>
          <LineTree lines={lines} childrenOf={childrenOf} />
        </div>
      ))}
      {roots.length === 0 ? <NoRows>Amazon returned no breakdown lines.</NoRows> : null}
      {reconciliation ? (
        <dl className="grid gap-1 border-t pt-2 text-caption">
          <div className="flex justify-between gap-3">
            <dt>Reconciliation: transaction breakdowns − Amazon total</dt>
            <dd>
              <Difference value={reconciliation.summaryDifferenceMinor} currency={tx.currency} />
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt>Reconciliation: item breakdowns − Amazon total</dt>
            <dd>
              <Difference value={reconciliation.itemDifferenceMinor} currency={tx.currency} />
            </dd>
          </div>
        </dl>
      ) : null}
    </div>
  );
}

export function FinancesSection({ finance }: { finance: OrderFinanceDetail }) {
  return (
    <Section title="Finances (Finances API v2024-06-19)">
      {finance.transactions.length === 0 ? (
        <NoRows>
          No financial transactions posted yet (Amazon Finances data can lag up to 48 hours).
        </NoRows>
      ) : (
        <div className="space-y-4">
          <Fields
            entries={[
              [
                "Product charges",
                formatStoredAmount(finance.summary.productChargesMinor, finance.summary.currency),
              ],
              [
                "Tax collected",
                formatStoredAmount(finance.summary.taxMinor, finance.summary.currency),
              ],
              ["TCS", formatStoredAmount(finance.summary.tcsMinor, finance.summary.currency)],
              [
                "Amazon fees",
                formatStoredAmount(finance.summary.amazonFeesMinor, finance.summary.currency),
              ],
              [
                "Promotions",
                formatStoredAmount(finance.summary.promoRebatesMinor, finance.summary.currency),
              ],
              [
                "Other / unclassified",
                formatStoredAmount(finance.summary.otherChargesMinor, finance.summary.currency),
              ],
              [
                "Net (Amazon transaction totals)",
                formatStoredAmount(finance.summary.netSettlementMinor, finance.summary.currency),
              ],
            ]}
          />

          {finance.summary.otherLines.length > 0 ? (
            <div className="rounded-lg border bg-muted/30 p-3">
              <p className="text-caption font-medium text-muted-foreground">
                Other / unclassified breakdown
              </p>
              <dl className="mt-1.5 space-y-1">
                {finance.summary.otherLines.map((line) => (
                  <div key={line.breakdownType} className="flex justify-between gap-2">
                    <dt className="font-mono text-caption">{line.breakdownType}</dt>
                    <dd className="font-medium">
                      {formatStoredAmount(line.amountMinor, line.currency)}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : null}

          <ul className="space-y-3">
            {finance.transactions.map((tx, index) => (
              <li key={tx.id} className="rounded-lg border p-3">
                <TransactionLines
                  tx={tx}
                  reconciliation={finance.reconciliations[index]}
                  superseded={finance.supersededTransactionIds.has(tx.transactionId)}
                />
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}
