import {
  getLatestFinancialBalances,
  listFinanceOrders,
  listFinancesSyncStatus,
  listSettlements,
  type SettlementRecord,
  type SettlementStatus,
} from "@amazonxbaj/db";
import { IST_OFFSET_MS } from "@amazonxbaj/shared";
import { BadgeIndianRupee, Clock, Hourglass, Landmark, Layers } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { EmptyState } from "@/components/empty-state";
import { FinanceSectionNav } from "@/components/finance/finance-nav";
import { PageHeader } from "@/components/page-header";
import { RefreshButton } from "@/components/refresh-button";
import { StatCard } from "@/components/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDateTime, formatStoredAmount } from "@/lib/format";
import { parseFinancePageState, toFinanceOrdersQuery } from "@/lib/finance-query";
import { getDb } from "@/server/db";
import { requirePageSession, resolveActiveSellerAccount } from "@/server/session";

export const metadata: Metadata = {
  title: "Settlements · Finance · Amazon India Seller Dashboard",
};

const SETTLEMENT_STATUSES: readonly SettlementStatus[] = [
  "Pending",
  "Processing",
  "Deferred",
  "Released",
  "Disbursed",
  "Failed",
  "Unknown",
];

type SortKey = "period_desc" | "period_asc" | "net_desc" | "net_asc";

function firstParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function parseDateParam(value: string): string | undefined {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;
}

function istDateKey(date: Date): string {
  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function statusBadgeVariant(
  status: SettlementStatus,
): "success" | "warning" | "danger" | "neutral" {
  if (status === "Disbursed" || status === "Released") return "success";
  if (status === "Pending" || status === "Processing" || status === "Deferred") return "warning";
  if (status === "Failed") return "danger";
  return "neutral";
}

function settlementsHref(params: {
  q?: string;
  from?: string;
  to?: string;
  status?: string;
  sort?: SortKey;
  page?: number;
  size?: number;
}): string {
  const qs = new URLSearchParams();
  if (params.q) qs.set("q", params.q);
  if (params.from) qs.set("from", params.from);
  if (params.to) qs.set("to", params.to);
  if (params.status) qs.set("status", params.status);
  if (params.sort && params.sort !== "period_desc") qs.set("sort", params.sort);
  if (params.page && params.page > 1) qs.set("page", String(params.page));
  if (params.size && params.size !== 25) qs.set("size", String(params.size));
  const encoded = qs.toString();
  return encoded ? `/finance/settlements?${encoded}` : "/finance/settlements";
}

function sumCurrencyConsistent(
  rows: readonly SettlementRecord[],
  pick: (r: SettlementRecord) => bigint,
): { amountMinor: bigint | null; currency: string | null } {
  if (rows.length === 0) return { amountMinor: null, currency: null };
  const currency = rows[0]?.currency ?? null;
  if (!currency) return { amountMinor: null, currency: null };
  let total = 0n;
  for (const row of rows) {
    if (row.currency !== currency) return { amountMinor: null, currency: null };
    total += pick(row);
  }
  return { amountMinor: total, currency };
}

export default async function FinanceSettlementsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const sp = await searchParams;
  const q = firstParam(sp.q).trim();
  const from = parseDateParam(firstParam(sp.from).trim());
  const to = parseDateParam(firstParam(sp.to).trim());
  const rawStatus = firstParam(sp.status).trim();
  const statusFilter = SETTLEMENT_STATUSES.includes(rawStatus as SettlementStatus)
    ? (rawStatus as SettlementStatus)
    : undefined;
  const rawSort = firstParam(sp.sort).trim();
  const sort: SortKey =
    rawSort === "period_asc" || rawSort === "net_desc" || rawSort === "net_asc"
      ? rawSort
      : "period_desc";
  const page = Math.max(1, Number.parseInt(firstParam(sp.page), 10) || 1);
  const size = Math.min(100, Math.max(10, Number.parseInt(firstParam(sp.size), 10) || 25));

  const session = await requirePageSession();
  const db = getDb();
  const { activeAccount } = await resolveActiveSellerAccount(db, session);

  const [allSettlements, financeData, syncStatus, balances] = activeAccount
    ? await Promise.all([
        listSettlements(db, activeAccount.id),
        listFinanceOrders(db, {
          ...toFinanceOrdersQuery(parseFinancePageState({ from, to })),
          sellerAccountId: activeAccount.id,
        }),
        listFinancesSyncStatus(db, activeAccount.id),
        getLatestFinancialBalances(db, activeAccount.id),
      ])
    : [
        [] as SettlementRecord[],
        {
          rows: [],
          total: 0,
          aggregates: {
            totalMatchingOrders: 0,
            postedOrdersCount: 0,
            deferredOrdersCount: 0,
            pendingOrdersCount: 0,
            deferredCurrency: null,
            deferredNetMinor: null,
            currency: null,
            productChargesMinor: null,
            taxMinor: null,
            tcsMinor: null,
            amazonFeesMinor: null,
            promoRebatesMinor: null,
            otherChargesMinor: null,
            netSettlementMinor: null,
            unclassifiedTotals: [],
          },
        },
        [],
        [],
      ];

  const lastSync = syncStatus
    .map((s) => s.lastSuccessAt)
    .filter((d): d is Date => d !== null)
    .sort((a, b) => b.getTime() - a.getTime())[0];

  const filtered = allSettlements.filter((row) => {
    if (q && !row.settlementId.toLowerCase().includes(q.toLowerCase())) return false;
    if (statusFilter && row.status !== statusFilter) return false;
    if (from && istDateKey(row.periodEnd) < from) return false;
    if (to && istDateKey(row.periodStart) > to) return false;
    return true;
  });

  const sorted = [...filtered].sort((a, b) => {
    if (sort === "period_asc") return a.periodEnd.getTime() - b.periodEnd.getTime();
    if (sort === "net_desc") {
      return a.netSettlementMinor === b.netSettlementMinor
        ? 0
        : a.netSettlementMinor > b.netSettlementMinor
          ? -1
          : 1;
    }
    if (sort === "net_asc") {
      return a.netSettlementMinor === b.netSettlementMinor
        ? 0
        : a.netSettlementMinor < b.netSettlementMinor
          ? -1
          : 1;
    }
    return b.periodEnd.getTime() - a.periodEnd.getTime();
  });

  const totalPages = Math.max(1, Math.ceil(sorted.length / size));
  const currentPage = Math.min(page, totalPages);
  const paged = sorted.slice((currentPage - 1) * size, currentPage * size);

  const totalSettlementSum = sumCurrencyConsistent(sorted, (r) => r.netSettlementMinor);
  const disbursedSettlements = sorted.filter((r) => r.status === "Disbursed");
  const disbursedSum = sumCurrencyConsistent(disbursedSettlements, (r) => r.netSettlementMinor);
  const pendingSettlements = sorted.filter(
    (r) => r.status === "Pending" || r.status === "Processing",
  );
  const pendingSum = sumCurrencyConsistent(pendingSettlements, (r) => r.netSettlementMinor);

  const { aggregates } = financeData;
  const periodLabel = from || to ? `${from ?? "Start"} to ${to ?? "Today"}` : "All synced dates";
  const hasFilters = Boolean(q || from || to || statusFilter || sort !== "period_desc");

  return (
    <>
      <PageHeader
        title="Finance"
        description={
          lastSync
            ? `Amazon India settlements and payout status · Last synced ${formatDateTime(lastSync.toISOString())}`
            : "Amazon India settlements and payout status · No finances sync yet"
        }
        actions={<RefreshButton />}
      />

      <FinanceSectionNav active="settlements" />

      <form
        method="get"
        action="/finance/settlements"
        role="search"
        aria-label="Settlement filters"
        className="flex flex-wrap items-end justify-between gap-2.5 rounded-xl border bg-card p-3 shadow-xs"
      >
        <div className="flex flex-wrap items-end gap-2.5">
          <div className="grid gap-1">
            <label htmlFor="settlement-q" className="text-caption font-medium">
              Settlement reference
            </label>
            <Input
              id="settlement-q"
              name="q"
              type="search"
              placeholder="Search ID…"
              defaultValue={q}
              className="w-44"
            />
          </div>
          <div className="grid gap-1">
            <label htmlFor="settlement-from" className="text-caption font-medium">
              Period from
            </label>
            <Input
              id="settlement-from"
              name="from"
              type="date"
              defaultValue={from ?? ""}
              className="w-40"
            />
          </div>
          <div className="grid gap-1">
            <label htmlFor="settlement-to" className="text-caption font-medium">
              Period to
            </label>
            <Input
              id="settlement-to"
              name="to"
              type="date"
              defaultValue={to ?? ""}
              className="w-40"
            />
          </div>
          <div className="grid gap-1">
            <label htmlFor="settlement-status" className="text-caption font-medium">
              Status
            </label>
            <select
              id="settlement-status"
              name="status"
              defaultValue={statusFilter ?? ""}
              className="h-9 rounded-md border bg-background px-2.5 text-body text-foreground"
            >
              <option value="">All statuses</option>
              {SETTLEMENT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-1">
            <label htmlFor="settlement-sort" className="text-caption font-medium">
              Sort
            </label>
            <select
              id="settlement-sort"
              name="sort"
              defaultValue={sort}
              className="h-9 rounded-md border bg-background px-2.5 text-body text-foreground"
            >
              <option value="period_desc">Latest first</option>
              <option value="period_asc">Oldest first</option>
              <option value="net_desc">Net highest</option>
              <option value="net_asc">Net lowest</option>
            </select>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button type="submit" size="sm">
            Apply
          </Button>
          {hasFilters ? (
            <Link
              href="/finance/settlements"
              className="inline-flex h-8 items-center rounded-lg border bg-card px-2.5 text-caption font-medium text-muted-foreground hover:text-foreground"
            >
              Clear
            </Link>
          ) : null}
        </div>
      </form>

      <section aria-label="Settlement summary" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard
          label="Total settlement amount"
          value={
            sorted.length > 0
              ? formatStoredAmount(totalSettlementSum.amountMinor, totalSettlementSum.currency)
              : undefined
          }
          missingLabel="Not available"
          description={
            sorted.length > 0
              ? `${sorted.length} settlement(s) · ${periodLabel}`
              : `No settlement records synced (${periodLabel})`
          }
          icon={BadgeIndianRupee}
        />
        <StatCard
          label="Paid / disbursed amount"
          value={
            disbursedSettlements.length > 0
              ? formatStoredAmount(disbursedSum.amountMinor, disbursedSum.currency)
              : undefined
          }
          missingLabel="Not available"
          description={
            disbursedSettlements.length > 0
              ? `${disbursedSettlements.length} disbursed settlement(s)`
              : "Bank payout confirmation is not synced from Amazon yet"
          }
          icon={Landmark}
        />
        <StatCard
          label="Pending settlement amount"
          value={
            pendingSettlements.length > 0
              ? formatStoredAmount(pendingSum.amountMinor, pendingSum.currency)
              : undefined
          }
          missingLabel="Not available"
          description={
            pendingSettlements.length > 0
              ? `${pendingSettlements.length} pending / processing settlement(s)`
              : "Requires settlement payout group status from Amazon"
          }
          icon={Clock}
        />
        <StatCard
          label="Deferred amount"
          value={
            aggregates.deferredNetMinor !== null
              ? formatStoredAmount(aggregates.deferredNetMinor, aggregates.deferredCurrency)
              : undefined
          }
          missingLabel="Not available"
          description={
            aggregates.deferredOrdersCount > 0
              ? `${aggregates.deferredOrdersCount} order(s) with deferred transactions · ${periodLabel}`
              : `No deferred transactions · ${periodLabel}`
          }
          icon={Hourglass}
        />
        <StatCard
          label="Total settlement count"
          value={allSettlements.length > 0 ? String(sorted.length) : undefined}
          missingLabel="Not available"
          description={
            allSettlements.length > 0
              ? `${sorted.reduce((n, r) => n + r.transactionCount, 0)} linked transaction(s)`
              : "No settlement identifiers in synced transactions"
          }
          icon={Layers}
        />
      </section>

      {balances.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Amazon account balances</CardTitle>
            <CardDescription>
              Latest account-level balance snapshot reported by Amazon Finances API (`listBalances`)
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {balances
              .filter((b) => b.depth <= 1)
              .map((b) => (
                <div
                  key={`${b.marketplaceId}:${b.accountType}:${b.path}`}
                  className="flex items-baseline justify-between gap-3 rounded-lg border bg-muted/20 px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="truncate text-body font-medium text-foreground">
                      {b.balanceType}
                    </p>
                    <p className="text-caption text-muted-foreground">
                      {b.accountType} · Snapshot {b.snapshotDate}
                    </p>
                  </div>
                  <span className="shrink-0 font-mono text-body font-semibold tabular-nums text-foreground">
                    {formatStoredAmount(b.amountMinor, b.currency)}
                  </span>
                </div>
              ))}
          </CardContent>
        </Card>
      ) : null}

      {allSettlements.length === 0 ? (
        <EmptyState
          title="No settlement records available"
          description="Amazon Finances API v2024-06-19 currently syncs per-order transactions (filtered by ORDER_ID), monthly summaries, and account balances, which do not include settlement payout groups or bank disbursement dates. Settlement-level records will appear here automatically when synced transactions include a SETTLEMENT_ID or FINANCIAL_EVENT_GROUP_ID reference, or when Financial Event Groups / Settlement Reports are integrated."
          action={
            <Link
              href="/finance"
              className="mt-2 inline-flex h-8 items-center rounded-lg border bg-card px-3 text-body font-medium text-foreground hover:bg-muted/60"
            >
              Back to Finance Overview
            </Link>
          }
        />
      ) : sorted.length === 0 ? (
        <EmptyState
          title="No settlements match these filters"
          description="Try clearing the search reference, date range, or status filter."
          action={
            <Link
              href="/finance/settlements"
              className="mt-2 inline-flex h-8 items-center rounded-lg border bg-card px-3 text-body font-medium text-foreground hover:bg-muted/60"
            >
              Clear filters
            </Link>
          }
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Settlements</CardTitle>
            <CardDescription>
              Grouped from synced financial transactions carrying an Amazon settlement or financial
              event group reference
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Settlement reference</TableHead>
                    <TableHead>Settlement period</TableHead>
                    <TableHead>Latest posted</TableHead>
                    <TableHead className="text-right">Total credits</TableHead>
                    <TableHead className="text-right">Total deductions</TableHead>
                    <TableHead className="text-right">Net settlement</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Transactions</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paged.map((row) => (
                    <TableRow key={row.settlementId}>
                      <TableCell className="font-mono text-body font-medium">
                        <div>{row.settlementId}</div>
                        <div className="font-sans text-caption text-muted-foreground">
                          {row.identifierType === "SETTLEMENT_ID"
                            ? "Settlement ID"
                            : "Financial Event Group"}
                        </div>
                      </TableCell>
                      <TableCell className="text-body text-muted-foreground">
                        {formatDateTime(row.periodStart.toISOString())} –{" "}
                        {formatDateTime(row.periodEnd.toISOString())}
                      </TableCell>
                      <TableCell className="text-body text-muted-foreground">
                        {formatDateTime(row.periodEnd.toISOString())}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {formatStoredAmount(row.totalCreditsMinor, row.currency)}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {formatStoredAmount(row.totalDeductionsMinor, row.currency)}
                      </TableCell>
                      <TableCell className="text-right font-mono font-semibold tabular-nums">
                        {formatStoredAmount(row.netSettlementMinor, row.currency)}
                      </TableCell>
                      <TableCell>
                        <Badge variant={statusBadgeVariant(row.status)}>{row.status}</Badge>
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {row.transactionCount}
                      </TableCell>
                      <TableCell className="text-right">
                        <Link
                          href={`/finance/settlements/${encodeURIComponent(row.settlementId)}`}
                          className="inline-flex h-7 items-center rounded-md border bg-card px-2.5 text-caption font-medium text-foreground hover:bg-muted/60"
                        >
                          View breakdown
                        </Link>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            {totalPages > 1 ? (
              <div className="flex items-center justify-between border-t pt-3 text-caption text-muted-foreground">
                <span>
                  Page {currentPage} of {totalPages} ({sorted.length} total)
                </span>
                <div className="flex items-center gap-2">
                  {currentPage > 1 ? (
                    <Link
                      href={settlementsHref({
                        q: q || undefined,
                        from,
                        to,
                        status: statusFilter,
                        sort,
                        page: currentPage - 1,
                        size,
                      })}
                      className="inline-flex h-7 items-center rounded-md border bg-card px-2.5 font-medium text-foreground hover:bg-muted/60"
                    >
                      Previous
                    </Link>
                  ) : null}
                  {currentPage < totalPages ? (
                    <Link
                      href={settlementsHref({
                        q: q || undefined,
                        from,
                        to,
                        status: statusFilter,
                        sort,
                        page: currentPage + 1,
                        size,
                      })}
                      className="inline-flex h-7 items-center rounded-md border bg-card px-2.5 font-medium text-foreground hover:bg-muted/60"
                    >
                      Next
                    </Link>
                  ) : null}
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>
      )}
    </>
  );
}
