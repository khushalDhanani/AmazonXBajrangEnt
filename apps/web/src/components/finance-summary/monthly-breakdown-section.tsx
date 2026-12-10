import type { StoredFinancialSummary } from "@amazonxbaj/db";
import { EmptyState } from "@/components/empty-state";
import { formatDateTime, NOT_AVAILABLE } from "@/lib/format";
import { buildSummaryBreakdownGroups } from "./breakdown-helpers";
import type { SerializableBreakdownData } from "./csv-export";
import { MonthlyBreakdownClient } from "./monthly-breakdown-client";

const toStr = (v: bigint | null) => (v === null ? null : v.toString());

export function MonthlyBreakdownSection({
  monthLabel,
  summaries,
  fetchedAt,
}: {
  monthLabel: string;
  summaries: readonly StoredFinancialSummary[];
  fetchedAt: Date | null;
}) {
  if (summaries.length === 0) {
    return (
      <EmptyState
        title="Not synced yet"
        description="The worker fetches Amazon's monthly summary once a day. Months appear here after it runs."
      />
    );
  }

  const first = summaries[0];
  const { columns, groups, netProceeds } = buildSummaryBreakdownGroups(summaries);
  const serializable: SerializableBreakdownData = {
    monthYm: first?.periodStart.slice(0, 7) ?? "",
    periodStart: first?.periodStart ?? "",
    periodEnd: first?.periodEnd ?? "",
    columns,
    groups: groups.map((g) => ({
      path: g.path,
      code: g.code,
      label: g.label,
      kind: g.kind,
      groupCells: g.groupCells.map((c) => ({
        accountType: c.accountType,
        amountMinor: toStr(c.amountMinor),
        currency: c.currency,
      })),
      totalMinor: toStr(g.totalMinor),
      totalCurrency: g.totalCurrency,
      rows: g.rows.map((r) => ({
        path: r.path,
        code: r.code,
        label: r.label,
        depth: r.depth,
        cells: r.cells.map((c) => ({
          accountType: c.accountType,
          amountMinor: toStr(c.amountMinor),
          currency: c.currency,
        })),
        totalMinor: toStr(r.totalMinor),
        totalCurrency: r.totalCurrency,
      })),
    })),
    netProceeds: {
      cells: netProceeds.cells.map((c) => ({
        accountType: c.accountType,
        amountMinor: toStr(c.amountMinor),
        currency: c.currency,
      })),
      totalMinor: toStr(netProceeds.totalMinor),
      totalCurrency: netProceeds.totalCurrency,
    },
  };

  return (
    <section aria-labelledby="summary-month" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="summary-month" className="text-title font-semibold">
          {monthLabel} breakdown
        </h2>
        <p className="text-caption text-muted-foreground">
          Up to {first?.periodEnd}. Last updated{" "}
          {fetchedAt ? formatDateTime(fetchedAt.toISOString()) : NOT_AVAILABLE}.
        </p>
      </div>

      <MonthlyBreakdownClient data={serializable} />
    </section>
  );
}
