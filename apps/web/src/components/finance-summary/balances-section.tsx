import type { StoredFinancialBalance } from "@amazonxbaj/db";
import { ChevronDown, Clock, Info, Lock, Unlock, Wallet } from "lucide-react";
import type { ComponentType } from "react";
import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatDateTime, formatStoredAmount, NOT_AVAILABLE } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  BALANCE_TYPE_META,
  buildBalanceBreakdownTable,
  computeBalanceOverview,
} from "./balance-helpers";
import { ExportBalancesButton } from "./export-balances-button";
import type { MonthlyKpiValue } from "./summary-kpis";

const dayLabel = new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeZone: "UTC" });

type BalanceTone = "neutral" | "success" | "warning";

const TONE_CLASSES: Record<
  BalanceTone,
  { iconBg: string; badgeVariant: "neutral" | "success" | "warning" }
> = {
  neutral: { iconBg: "bg-status-neutral-bg text-status-neutral-fg", badgeVariant: "neutral" },
  success: { iconBg: "bg-status-success-bg text-status-success-fg", badgeVariant: "success" },
  warning: { iconBg: "bg-status-warning-bg text-status-warning-fg", badgeVariant: "warning" },
};

function formatBalanceAmount(value: MonthlyKpiValue): { text: string; muted: boolean } {
  if (value.status === "available") {
    return { text: formatStoredAmount(value.amountMinor, value.currency), muted: false };
  }
  return {
    text: value.reason === "not_synced" ? "Not synced" : NOT_AVAILABLE,
    muted: true,
  };
}

interface BalanceCardSpec {
  id: string;
  balanceType: string;
  badgeLabel: string;
  value: MonthlyKpiValue;
  tone: BalanceTone;
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
}

export function BalancesSection({ balances }: { balances: readonly StoredFinancialBalance[] }) {
  if (balances.length === 0) {
    return (
      <section aria-labelledby="balances" className="space-y-2">
        <h2 id="balances" className="text-title font-semibold">
          Balances
        </h2>
        <EmptyState
          title="Balances not synced yet"
          description="The worker fetches Amazon's account balances once a day. They appear here after it runs."
        />
      </section>
    );
  }

  const overview = computeBalanceOverview(balances);
  const breakdown = buildBalanceBreakdownTable(balances);
  const snapshotDate = balances[0]?.snapshotDate;
  const fetchedAt = balances[0]?.fetchedAt ?? null;
  const amazonLastUpdated = balances.find((b) => b.lastUpdatedTime)?.lastUpdatedTime ?? null;

  const cards: BalanceCardSpec[] = [
    {
      id: "total",
      balanceType: "TOTAL",
      badgeLabel: "Account total",
      value: overview.total,
      tone: "neutral",
      icon: Wallet,
    },
    {
      id: "available",
      balanceType: "AVAILABLE",
      badgeLabel: "Available",
      value: overview.available,
      tone: "success",
      icon: Unlock,
    },
    {
      id: "reserved",
      balanceType: "RESERVED",
      badgeLabel: "Reserved",
      value: overview.reserved,
      tone: "warning",
      icon: Lock,
    },
    {
      id: "deferred",
      balanceType: "DEFERRED",
      badgeLabel: "Deferred",
      value: overview.deferred,
      tone: "warning",
      icon: Clock,
    },
  ];

  return (
    <section aria-labelledby="balances" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="balances" className="text-title font-semibold">
          Balances
        </h2>
        <p className="text-caption text-muted-foreground">
          {snapshotDate ? `As of ${dayLabel.format(new Date(`${snapshotDate}T00:00:00Z`))}. ` : ""}
          Last updated {fetchedAt ? formatDateTime(fetchedAt.toISOString()) : NOT_AVAILABLE}.
          {amazonLastUpdated ? ` Amazon timestamp: ${amazonLastUpdated}.` : ""}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => {
          const meta = BALANCE_TYPE_META[card.balanceType];
          const amount = formatBalanceAmount(card.value);
          const styles = TONE_CLASSES[card.tone];
          const Icon = card.icon;
          return (
            <Card key={card.id} size="sm">
              <CardContent className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-body font-medium text-muted-foreground">
                        {meta?.label ?? card.balanceType}
                      </span>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            aria-label={`About ${meta?.label ?? card.balanceType}`}
                            className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                          >
                            <Info aria-hidden="true" className="size-3.5" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="top" className="max-w-xs text-left leading-snug">
                          {meta?.tooltip}
                        </TooltipContent>
                      </Tooltip>
                    </div>
                    <Badge variant={styles.badgeVariant}>{card.badgeLabel}</Badge>
                  </div>
                  <span className={cn("shrink-0 rounded-lg p-1.5", styles.iconBg)}>
                    <Icon aria-hidden={true} className="size-4" />
                  </span>
                </div>

                <p
                  className={cn(
                    "tabular-nums",
                    amount.muted
                      ? "text-lead font-medium text-muted-foreground"
                      : "text-heading font-bold tracking-tight",
                  )}
                >
                  {amount.text}
                </p>

                <p className="text-caption text-muted-foreground">{meta?.description}</p>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <details className="group rounded-xl border bg-card shadow-xs">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-body font-medium select-none hover:bg-muted/40 [&::-webkit-details-marker]:hidden">
          <div className="flex flex-wrap items-center gap-2">
            <span>Detailed balance breakdown</span>
            <span className="text-caption font-normal text-muted-foreground">
              By payment account (COD fees vs electronic transactions)
            </span>
          </div>
          <ChevronDown
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
          />
        </summary>
        <div className="border-t">
          <div className="flex items-center justify-end border-b bg-muted/20 px-4 py-2">
            <ExportBalancesButton
              snapshotDate={snapshotDate ?? "latest"}
              columns={breakdown.columns}
              rows={breakdown.rows.map((r) => ({
                ...r,
                cells: r.cells.map((c) => ({
                  ...c,
                  amountMinor: c.amountMinor === null ? null : c.amountMinor.toString(),
                })),
                totalMinor: r.totalMinor === null ? null : r.totalMinor.toString(),
              }))}
            />
          </div>

          <div className="divide-y md:hidden">
            {breakdown.rows.map((row) => (
              <div
                key={row.balanceType}
                className={cn("space-y-1.5 px-4 py-3", row.depth >= 2 && "bg-muted/20 pl-7")}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span
                    className={cn("text-body", row.depth === 0 ? "font-semibold" : "font-medium")}
                  >
                    {row.label}
                  </span>
                  <span className="text-body font-semibold tabular-nums">
                    {formatStoredAmount(row.totalMinor, row.totalCurrency)}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-caption text-muted-foreground">
                  {row.cells.map((cell, idx) => (
                    <div
                      key={cell.accountType}
                      className="flex items-baseline justify-between gap-1"
                    >
                      <span>{breakdown.columns[idx]?.label}:</span>
                      <span className="tabular-nums text-foreground">
                        {formatStoredAmount(cell.amountMinor, cell.currency)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="hidden md:block">
            <Table containerClassName="overflow-auto">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Balance type</TableHead>
                  {breakdown.columns.map((col) => (
                    <TableHead key={col.accountType} className="text-right">
                      {col.label}
                    </TableHead>
                  ))}
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {breakdown.rows.map((row) => (
                  <TableRow key={row.balanceType}>
                    <TableCell
                      className={cn(
                        row.depth === 0 && "font-semibold",
                        row.depth === 1 && "pl-8 font-medium",
                        row.depth >= 2 && "pl-14 text-muted-foreground",
                      )}
                    >
                      <span>{row.label}</span>
                    </TableCell>
                    {row.cells.map((cell) => (
                      <TableCell key={cell.accountType} className="text-right tabular-nums">
                        {formatStoredAmount(cell.amountMinor, cell.currency)}
                      </TableCell>
                    ))}
                    <TableCell className="text-right font-medium tabular-nums">
                      {formatStoredAmount(row.totalMinor, row.totalCurrency)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      </details>
    </section>
  );
}
