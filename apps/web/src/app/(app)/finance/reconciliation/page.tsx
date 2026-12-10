import { getFinanceReconciliation, listFinancesSyncStatus } from "@amazonxbaj/db";
import { AlertTriangle, CheckCircle2, Clock, FileCheck2 } from "lucide-react";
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
import { getDb } from "@/server/db";
import { requirePageSession, resolveActiveSellerAccount } from "@/server/session";

export const metadata: Metadata = {
  title: "Reconciliation · Finance · Amazon India Seller Dashboard",
};

function firstParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function parseDateParam(value: string): string | undefined {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;
}

export default async function FinanceReconciliationPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const sp = await searchParams;
  const from = parseDateParam(firstParam(sp.from).trim());
  const to = parseDateParam(firstParam(sp.to).trim());

  const session = await requirePageSession();
  const db = getDb();
  const { activeAccount } = await resolveActiveSellerAccount(db, session);

  const [recon, syncStatus] = activeAccount
    ? await Promise.all([
        getFinanceReconciliation(db, {
          sellerAccountId: activeAccount.id,
          from,
          to,
        }),
        listFinancesSyncStatus(db, activeAccount.id),
      ])
    : [
        {
          nonCancelledOrdersCount: 0,
          ordersWithFinancesCount: 0,
          ordersPendingFinancesCount: 0,
          totalTransactionsCount: 0,
          reconciledTransactionsCount: 0,
          mismatchedTransactionsCount: 0,
          noBreakdownLinesCount: 0,
          transactionsWithoutOrderIdCount: 0,
          transactionsWithoutSettlementIdCount: 0,
          discrepancies: [],
        },
        [],
      ];

  const lastSync = syncStatus
    .map((s) => s.lastSuccessAt)
    .filter((d): d is Date => d !== null)
    .sort((a, b) => b.getTime() - a.getTime())[0];

  const hasFilters = Boolean(from || to);

  return (
    <>
      <PageHeader
        title="Finance"
        description={
          lastSync
            ? `Order-to-finances coverage and breakdown reconciliation · Last synced ${formatDateTime(lastSync.toISOString())}`
            : "Order-to-finances coverage and breakdown reconciliation · No finances sync yet"
        }
        actions={<RefreshButton />}
      />

      <FinanceSectionNav active="reconciliation" />

      <form
        method="get"
        action="/finance/reconciliation"
        role="search"
        aria-label="Reconciliation period"
        className="flex flex-wrap items-end justify-between gap-2.5 rounded-xl border bg-card p-3 shadow-xs"
      >
        <div className="flex flex-wrap items-end gap-2.5">
          <div className="grid gap-1">
            <label htmlFor="recon-from" className="text-caption font-medium">
              From
            </label>
            <Input
              id="recon-from"
              name="from"
              type="date"
              defaultValue={from ?? ""}
              className="w-40"
            />
          </div>
          <div className="grid gap-1">
            <label htmlFor="recon-to" className="text-caption font-medium">
              To
            </label>
            <Input id="recon-to" name="to" type="date" defaultValue={to ?? ""} className="w-40" />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button type="submit" size="sm">
            Apply
          </Button>
          {hasFilters ? (
            <Link
              href="/finance/reconciliation"
              className="inline-flex h-8 items-center rounded-lg border bg-card px-2.5 text-caption font-medium text-muted-foreground hover:text-foreground"
            >
              Clear
            </Link>
          ) : null}
        </div>
      </form>

      <section
        aria-label="Reconciliation summary"
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
      >
        <StatCard
          label="Orders with finances"
          value={`${recon.ordersWithFinancesCount} / ${recon.nonCancelledOrdersCount}`}
          description="Non-cancelled orders matched to synced Amazon transactions"
          icon={FileCheck2}
        />
        <StatCard
          label="Pending finances"
          value={String(recon.ordersPendingFinancesCount)}
          description="Non-cancelled orders awaiting Finances API (up to 48h lag)"
          icon={Clock}
        />
        <StatCard
          label="Reconciled transactions"
          value={`${recon.reconciledTransactionsCount} / ${recon.totalTransactionsCount}`}
          description="Transaction total equals sum of root breakdown lines"
          icon={CheckCircle2}
        />
        <StatCard
          label="Breakdown discrepancies"
          value={String(recon.mismatchedTransactionsCount)}
          description="Transactions where totalAmountMinor ≠ breakdown sum"
          icon={AlertTriangle}
        />
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Reconciliation checks</CardTitle>
          <CardDescription>
            Automated integrity checks across synced Orders API and Finances API `v2024-06-19` data
          </CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="divide-y">
            <div className="flex items-center justify-between gap-4 py-2.5">
              <div>
                <dt className="text-body font-medium text-foreground">
                  Transaction total vs breakdown lines
                </dt>
                <dd className="text-caption text-muted-foreground">
                  Verifies `fin_transactions.total_amount_minor` matches `items/` root lines (or
                  top-level lines when no `items/` exist)
                </dd>
              </div>
              <Badge variant={recon.mismatchedTransactionsCount === 0 ? "success" : "danger"}>
                {recon.mismatchedTransactionsCount === 0
                  ? "Reconciled"
                  : `${recon.mismatchedTransactionsCount} mismatch(es)`}
              </Badge>
            </div>
            <div className="flex items-center justify-between gap-4 py-2.5">
              <div>
                <dt className="text-body font-medium text-foreground">
                  Transactions without breakdown lines
                </dt>
                <dd className="text-caption text-muted-foreground">
                  Synced transactions where Amazon returned an empty breakdown array
                </dd>
              </div>
              <Badge variant={recon.noBreakdownLinesCount === 0 ? "neutral" : "warning"}>
                {recon.noBreakdownLinesCount}
              </Badge>
            </div>
            <div className="flex items-center justify-between gap-4 py-2.5">
              <div>
                <dt className="text-body font-medium text-foreground">
                  Transactions without settlement reference
                </dt>
                <dd className="text-caption text-muted-foreground">
                  Transactions missing `SETTLEMENT_ID` or `FINANCIAL_EVENT_GROUP_ID` (bank payout
                  reconciliation requires Settlement Reports)
                </dd>
              </div>
              <Badge
                variant={recon.transactionsWithoutSettlementIdCount === 0 ? "success" : "warning"}
              >
                {recon.transactionsWithoutSettlementIdCount} / {recon.totalTransactionsCount}
              </Badge>
            </div>
            <div className="flex items-center justify-between gap-4 py-2.5">
              <div>
                <dt className="text-body font-medium text-foreground">Non-order transactions</dt>
                <dd className="text-caption text-muted-foreground">
                  Synced transactions without an `amazonOrderId` reference
                </dd>
              </div>
              <Badge variant="neutral">{recon.transactionsWithoutOrderIdCount}</Badge>
            </div>
          </dl>
        </CardContent>
      </Card>

      {recon.discrepancies.length === 0 ? (
        <EmptyState
          title="No transaction breakdown discrepancies"
          description="Every synced transaction with breakdown lines reconciles to the exact paisa."
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Transaction discrepancies</CardTitle>
            <CardDescription>
              Transactions where Amazon&apos;s `totalAmount` differs from the sum of root breakdown
              lines
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Posted (IST)</TableHead>
                    <TableHead>Transaction ID</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead className="text-right">Transaction total</TableHead>
                    <TableHead className="text-right">Breakdown sum</TableHead>
                    <TableHead className="text-right">Difference</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {recon.discrepancies.map((item) => (
                    <TableRow key={item.transactionId}>
                      <TableCell className="text-caption text-muted-foreground">
                        {formatDateTime(item.postedDate.toISOString())}
                      </TableCell>
                      <TableCell className="font-mono text-caption">
                        <Link
                          href={`/finance/transactions/${encodeURIComponent(item.transactionId)}`}
                          className="text-primary underline-offset-4 hover:underline"
                        >
                          {item.transactionId}
                        </Link>
                      </TableCell>
                      <TableCell className="text-body">{item.transactionType}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {formatStoredAmount(item.transactionTotalMinor, item.currency)}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {formatStoredAmount(item.breakdownSumMinor, item.currency)}
                      </TableCell>
                      <TableCell className="text-right font-mono font-semibold tabular-nums text-status-danger-fg">
                        {formatStoredAmount(item.differenceMinor, item.currency)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}
    </>
  );
}
