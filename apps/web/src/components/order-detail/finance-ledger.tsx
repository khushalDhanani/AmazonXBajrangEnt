import type {
  FinTransactionWithBreakdowns,
  OrderFinanceDetail,
  TransactionReconciliation,
} from "@amazonxbaj/db";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatStoredAmount, formatText } from "@/lib/format";
import { buildLedgerView, type LedgerGroup, type LedgerNode } from "./ledger";
import { formatStoredDateTime } from "./section";

function amountToneClass(amountMinor: bigint): string {
  if (amountMinor < 0n) return "text-status-danger-fg";
  if (amountMinor > 0n) return "text-status-success-fg";
  return "text-foreground";
}

function Nodes({ nodes }: { nodes: readonly LedgerNode[] }) {
  return (
    <ul className="space-y-1 border-l pl-3">
      {nodes.map((node) => (
        <li key={node.id}>
          <div className="flex justify-between gap-3">
            <span className="font-mono text-caption break-all">{node.label}</span>
            <span
              className={`font-mono font-medium tabular-nums whitespace-nowrap ${amountToneClass(node.amountMinor)}`}
            >
              {formatStoredAmount(node.amountMinor, node.currency)}
            </span>
          </div>
          {node.children.length > 0 ? <Nodes nodes={node.children} /> : null}
        </li>
      ))}
    </ul>
  );
}

function Groups({ groups }: { groups: readonly LedgerGroup[] }) {
  return (
    <div className="space-y-2">
      {groups.map((group) => (
        <div key={group.label}>
          <p className="text-caption font-medium text-muted-foreground">{group.label}</p>
          <Nodes nodes={group.nodes} />
        </div>
      ))}
    </div>
  );
}

function Reconciliation({
  reconciliation,
  currency,
}: {
  reconciliation: TransactionReconciliation | undefined;
  currency: string;
}) {
  if (!reconciliation) return null;
  const differences = [
    ["Transaction breakdowns − Amazon total", reconciliation.summaryDifferenceMinor],
    ["Item breakdowns − Amazon total", reconciliation.itemDifferenceMinor],
  ] as const;
  const mismatched = differences.filter(([, value]) => value !== null && value !== 0n);
  if (mismatched.length === 0) return null;
  return (
    <dl className="grid gap-1 rounded-lg border border-status-danger-border bg-status-danger-bg p-2 text-caption text-status-danger-fg">
      {mismatched.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-3">
          <dt>Does not reconcile: {label}</dt>
          <dd className="font-semibold">{formatStoredAmount(value, currency)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** "reconciled" when every available difference is 0n, "mismatch" when any is non-zero. */
function reconciliationState(
  reconciliation: TransactionReconciliation | undefined,
): "reconciled" | "mismatch" | "none" {
  const values = reconciliation
    ? [reconciliation.summaryDifferenceMinor, reconciliation.itemDifferenceMinor].filter(
        (value): value is bigint => value !== null,
      )
    : [];
  if (values.length === 0) return "none";
  return values.every((value) => value === 0n) ? "reconciled" : "mismatch";
}

function Transaction({
  tx,
  reconciliation,
  superseded,
}: {
  tx: FinTransactionWithBreakdowns;
  reconciliation: TransactionReconciliation | undefined;
  superseded: boolean;
}) {
  const view = buildLedgerView(tx);
  const state = reconciliationState(reconciliation);
  return (
    <details
      // A transaction that does not reconcile starts open, so the difference is seen.
      open={state === "mismatch"}
      className={`group rounded-lg border p-3 ${state === "mismatch" ? "border-status-danger-border" : ""}`}
    >
      <summary className="flex cursor-pointer flex-wrap items-baseline justify-between gap-2 rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        <span className="font-medium">
          {tx.transactionType} · {formatText(tx.transactionStatus)}
          {superseded ? " (superseded)" : ""}
        </span>
        <span className="flex items-center gap-2">
          {state === "reconciled" ? <Badge variant="success">Reconciled</Badge> : null}
          {state === "mismatch" ? <Badge variant="danger">Does not reconcile</Badge> : null}
          <span
            className={`font-mono font-semibold tabular-nums ${amountToneClass(tx.totalAmountMinor)}`}
          >
            {formatStoredAmount(tx.totalAmountMinor, tx.currency)}
          </span>
        </span>
      </summary>
      <div className="mt-2 space-y-3">
        <p className="text-caption text-muted-foreground">
          {formatStoredDateTime(tx.postedDate)} ·{" "}
          <span className="font-mono">{tx.transactionId}</span>
          {tx.description ? ` · ${tx.description}` : ""}
        </p>
        {view.viewsDiffer && view.byItem && view.byTransaction ? (
          <Tabs defaultValue="item">
            <TabsList>
              <TabsTrigger value="item">By item</TabsTrigger>
              <TabsTrigger value="transaction">By transaction</TabsTrigger>
            </TabsList>
            <TabsContent value="item">
              <Groups groups={view.byItem} />
            </TabsContent>
            <TabsContent value="transaction">
              <Groups groups={view.byTransaction} />
            </TabsContent>
          </Tabs>
        ) : (view.byItem ?? view.byTransaction) ? (
          <Groups groups={view.byItem ?? view.byTransaction ?? []} />
        ) : (
          <p className="text-muted-foreground">Amazon returned no breakdown lines.</p>
        )}
        <Reconciliation reconciliation={reconciliation} currency={tx.currency} />
      </div>
    </details>
  );
}

/** Every Finances transaction for the order, collapsed, as Amazon returned it. */
export function FinanceLedger({ finance }: { finance: OrderFinanceDetail }) {
  if (finance.transactions.length === 0) return null;
  return (
    <div className="space-y-2">
      <h3 className="font-medium">Finance ledger (Finances API v2024-06-19)</h3>
      <ul className="space-y-2">
        {finance.transactions.map((tx, index) => (
          <li key={tx.id}>
            <Transaction
              tx={tx}
              reconciliation={finance.reconciliations[index]}
              superseded={finance.supersededTransactionIds.has(tx.transactionId)}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
