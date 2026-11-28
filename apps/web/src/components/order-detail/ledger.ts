import type { FinTransactionWithBreakdowns } from "@amazonxbaj/db";

type BreakdownLine = FinTransactionWithBreakdowns["breakdownLines"][number];

/** A breakdown line; single-child chains with the same amount are merged into one label. */
export interface LedgerNode {
  id: string;
  label: string;
  amountMinor: bigint;
  currency: string;
  children: LedgerNode[];
}

export interface LedgerGroup {
  label: string;
  nodes: LedgerNode[];
}

export interface LedgerView {
  byItem: LedgerGroup[] | null;
  byTransaction: LedgerGroup[] | null;
  /** True when both views exist and their totals differ, so both are offered. */
  viewsDiffer: boolean;
}

function toNode(line: BreakdownLine, childrenOf: ReadonlyMap<string, BreakdownLine[]>): LedgerNode {
  let label = line.breakdownType;
  let current = line;
  for (;;) {
    const children = childrenOf.get(current.id) ?? [];
    const only = children.length === 1 ? children[0] : undefined;
    if (!only || only.amountMinor !== current.amountMinor) break;
    label = `${label} › ${only.breakdownType}`;
    current = only;
  }
  return {
    id: line.id,
    label,
    amountMinor: line.amountMinor,
    currency: line.currency,
    children: (childrenOf.get(current.id) ?? []).map((child) => toNode(child, childrenOf)),
  };
}

const sum = (nodes: readonly LedgerNode[]) => nodes.reduce((a, node) => a + node.amountMinor, 0n);

/**
 * Item-level lines grouped by SKU, and transaction-level lines, for one transaction. The page
 * shows item lines when they exist, else transaction lines, and both only when they disagree.
 */
export function buildLedgerView(tx: FinTransactionWithBreakdowns): LedgerView {
  const childrenOf = new Map<string, BreakdownLine[]>();
  for (const line of tx.breakdownLines) {
    if (line.parentId === null) continue;
    const list = childrenOf.get(line.parentId);
    if (list) list.push(line);
    else childrenOf.set(line.parentId, [line]);
  }
  const roots = tx.breakdownLines.filter((line) => line.parentId === null);

  const itemGroups = new Map<string, BreakdownLine[]>();
  for (const line of roots) {
    const match = /^items\/(\d+)\//.exec(line.path);
    if (!match?.[1]) continue;
    const list = itemGroups.get(match[1]);
    if (list) list.push(line);
    else itemGroups.set(match[1], [line]);
  }
  const byItem =
    itemGroups.size === 0
      ? null
      : [...itemGroups.entries()].map(([index, lines]) => {
          const skus = [...new Set(lines.flatMap((line) => (line.sku === null ? [] : [line.sku])))];
          return {
            label: skus.length > 0 ? skus.join(", ") : `Item ${Number(index) + 1} (no SKU)`,
            nodes: lines.map((line) => toNode(line, childrenOf)),
          };
        });

  const txRoots = roots.filter((line) => line.path.startsWith("breakdowns/"));
  const byTransaction =
    txRoots.length === 0
      ? null
      : [{ label: "Transaction", nodes: txRoots.map((line) => toNode(line, childrenOf)) }];

  const viewsDiffer =
    byItem !== null &&
    byTransaction !== null &&
    sum(byItem.flatMap((group) => group.nodes)) !== sum(byTransaction[0]?.nodes ?? []);

  return { byItem, byTransaction, viewsDiffer };
}
