import {
  listFinancesSyncStatus,
  listFinancialTransactions,
  type FinancialTransactionSort,
} from "@amazonxbaj/db";
import { ArrowDownLeft, ArrowUpRight, ListFilter, Wallet } from "lucide-react";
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
  title: "Transactions · Finance · Amazon India Seller Dashboard",
};

function firstParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function parseDateParam(value: string): string | undefined {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;
}

function statusBadgeVariant(status: string | null): "success" | "warning" | "neutral" {
  const upper = (status ?? "").trim().toUpperCase();
  if (upper === "RELEASED") return "success";
  if (upper === "DEFERRED" || upper === "DEFERRED_RELEASED") return "warning";
  return "neutral";
}

function transactionsHref(params: {
  q?: string;
  from?: string;
  to?: string;
  type?: string;
  status?: string;
  sort?: FinancialTransactionSort;
  page?: number;
  size?: number;
}): string {
  const qs = new URLSearchParams();
  if (params.q) qs.set("q", params.q);
  if (params.from) qs.set("from", params.from);
  if (params.to) qs.set("to", params.to);
  if (params.type) qs.set("type", params.type);
  if (params.status) qs.set("status", params.status);
  if (params.sort && params.sort !== "posted_desc") qs.set("sort", params.sort);
  if (params.page && params.page > 1) qs.set("page", String(params.page));
  if (params.size && params.size !== 25) qs.set("size", String(params.size));
  const encoded = qs.toString();
  return encoded ? `/finance/transactions?${encoded}` : "/finance/transactions";
}

export default async function FinanceTransactionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const sp = await searchParams;
  const q = firstParam(sp.q).trim();
  const from = parseDateParam(firstParam(sp.from).trim());
  const to = parseDateParam(firstParam(sp.to).trim());
  const type = firstParam(sp.type).trim() || undefined;
  const status = firstParam(sp.status).trim() || undefined;
  const rawSort = firstParam(sp.sort).trim();
  const sort: FinancialTransactionSort =
    rawSort === "posted_asc" || rawSort === "amount_desc" || rawSort === "amount_asc"
      ? rawSort
      : "posted_desc";
  const page = Math.max(1, Number.parseInt(firstParam(sp.page), 10) || 1);
  const size = Math.min(100, Math.max(10, Number.parseInt(firstParam(sp.size), 10) || 25));

  const session = await requirePageSession();
  const db = getDb();
  const { activeAccount } = await resolveActiveSellerAccount(db, session);

  const [txData, syncStatus] = activeAccount
    ? await Promise.all([
        listFinancialTransactions(db, {
          sellerAccountId: activeAccount.id,
          q: q || undefined,
          from,
          to,
          type,
          status,
          sort,
          page,
          size,
        }),
        listFinancesSyncStatus(db, activeAccount.id),
      ])
    : [
        {
          rows: [],
          total: 0,
          aggregates: {
            totalCount: 0,
            releasedCount: 0,
            deferredCount: 0,
            currency: null,
            netAmountMinor: null,
            creditsAmountMinor: null,
            deductionsAmountMinor: null,
          },
          availableTypes: [],
          availableStatuses: [],
        },
        [],
      ];

  const lastSync = syncStatus
    .map((s) => s.lastSuccessAt)
    .filter((d): d is Date => d !== null)
    .sort((a, b) => b.getTime() - a.getTime())[0];

  const { rows, total, aggregates, availableTypes, availableStatuses } = txData;
  const totalPages = Math.max(1, Math.ceil(total / size));
  const currentPage = Math.min(page, totalPages);
  const hasFilters = Boolean(q || from || to || type || status || sort !== "posted_desc");

  return (
    <>
      <PageHeader
        title="Finance"
        description={
          lastSync
            ? `Amazon Finances API transactions · Last synced ${formatDateTime(lastSync.toISOString())}`
            : "Amazon Finances API transactions · No finances sync yet"
        }
        actions={<RefreshButton />}
      />

      <FinanceSectionNav active="transactions" />

      <form
        method="get"
        action="/finance/transactions"
        role="search"
        aria-label="Transaction filters"
        className="flex flex-wrap items-end justify-between gap-2.5 rounded-xl border bg-card p-3 shadow-xs"
      >
        <div className="flex flex-wrap items-end gap-2.5">
          <div className="grid gap-1">
            <label htmlFor="tx-q" className="text-caption font-medium">
              Search
            </label>
            <Input
              id="tx-q"
              name="q"
              type="search"
              placeholder="Transaction, order, description…"
              defaultValue={q}
              className="w-56"
            />
          </div>
          <div className="grid gap-1">
            <label htmlFor="tx-from" className="text-caption font-medium">
              Posted from
            </label>
            <Input
              id="tx-from"
              name="from"
              type="date"
              defaultValue={from ?? ""}
              className="w-40"
            />
          </div>
          <div className="grid gap-1">
            <label htmlFor="tx-to" className="text-caption font-medium">
              Posted to
            </label>
            <Input id="tx-to" name="to" type="date" defaultValue={to ?? ""} className="w-40" />
          </div>
          <div className="grid gap-1">
            <label htmlFor="tx-type" className="text-caption font-medium">
              Type
            </label>
            <select
              id="tx-type"
              name="type"
              defaultValue={type ?? ""}
              className="h-9 rounded-md border bg-background px-2.5 text-body text-foreground"
            >
              <option value="">All types</option>
              {availableTypes.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-1">
            <label htmlFor="tx-status" className="text-caption font-medium">
              Status
            </label>
            <select
              id="tx-status"
              name="status"
              defaultValue={status ?? ""}
              className="h-9 rounded-md border bg-background px-2.5 text-body text-foreground"
            >
              <option value="">All statuses</option>
              {availableStatuses.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-1">
            <label htmlFor="tx-sort" className="text-caption font-medium">
              Sort
            </label>
            <select
              id="tx-sort"
              name="sort"
              defaultValue={sort}
              className="h-9 rounded-md border bg-background px-2.5 text-body text-foreground"
            >
              <option value="posted_desc">Newest posted</option>
              <option value="posted_asc">Oldest posted</option>
              <option value="amount_desc">Amount highest</option>
              <option value="amount_asc">Amount lowest</option>
            </select>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button type="submit" size="sm">
            Apply
          </Button>
          {hasFilters ? (
            <Link
              href="/finance/transactions"
              className="inline-flex h-8 items-center rounded-lg border bg-card px-2.5 text-caption font-medium text-muted-foreground hover:text-foreground"
            >
              Clear
            </Link>
          ) : null}
        </div>
      </form>

      <section
        aria-label="Transactions summary"
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
      >
        <StatCard
          label="Matching transactions"
          value={String(aggregates.totalCount)}
          description={`${aggregates.releasedCount} released · ${aggregates.deferredCount} deferred`}
          icon={ListFilter}
        />
        <StatCard
          label="Net transaction total"
          value={
            aggregates.totalCount > 0
              ? formatStoredAmount(aggregates.netAmountMinor, aggregates.currency)
              : undefined
          }
          missingLabel="Not available"
          description="Sum of matching Amazon transaction totals"
          icon={Wallet}
        />
        <StatCard
          label="Positive transactions"
          value={
            aggregates.totalCount > 0
              ? formatStoredAmount(aggregates.creditsAmountMinor, aggregates.currency)
              : undefined
          }
          missingLabel="Not available"
          description="Net-positive financial events"
          icon={ArrowDownLeft}
        />
        <StatCard
          label="Negative transactions"
          value={
            aggregates.totalCount > 0
              ? formatStoredAmount(aggregates.deductionsAmountMinor, aggregates.currency)
              : undefined
          }
          missingLabel="Not available"
          description="Refunds and net-negative charges"
          icon={ArrowUpRight}
        />
      </section>

      {total === 0 ? (
        <EmptyState
          title={
            hasFilters
              ? "No transactions match these filters"
              : "No financial transactions synced yet"
          }
          description={
            hasFilters
              ? "Try clearing the search query, date range, type, or status filter."
              : "Transactions synced from Amazon Finances API v2024-06-19 will appear here."
          }
          action={
            hasFilters ? (
              <Link
                href="/finance/transactions"
                className="mt-2 inline-flex h-8 items-center rounded-lg border bg-card px-3 text-body font-medium text-foreground hover:bg-muted/60"
              >
                Clear filters
              </Link>
            ) : undefined
          }
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Transactions</CardTitle>
            <CardDescription>
              Raw transaction ledger synced from Amazon Finances API v2024-06-19
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Posted (IST)</TableHead>
                    <TableHead>Transaction ID</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Order reference</TableHead>
                    <TableHead>Settlement reference</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="text-caption text-muted-foreground">
                        {formatDateTime(row.postedDate.toISOString())}
                      </TableCell>
                      <TableCell>
                        <div className="font-mono text-caption font-medium">
                          {row.transactionId}
                        </div>
                        {row.description ? (
                          <div className="max-w-xs truncate text-caption text-muted-foreground">
                            {row.description}
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-body">{row.transactionType}</TableCell>
                      <TableCell className="font-mono text-caption">
                        {row.amazonOrderId ? (
                          <Link
                            href={`/orders/${encodeURIComponent(row.amazonOrderId)}`}
                            className="text-primary underline-offset-4 hover:underline"
                          >
                            {row.amazonOrderId}
                          </Link>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="font-mono text-caption">
                        {row.settlementId ? (
                          <Link
                            href={`/finance/settlements/${encodeURIComponent(row.settlementId)}`}
                            className="text-primary underline-offset-4 hover:underline"
                          >
                            {row.settlementId}
                          </Link>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant={statusBadgeVariant(row.transactionStatus)}>
                          {row.transactionStatus ?? "Unknown"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right font-mono font-semibold tabular-nums">
                        {formatStoredAmount(row.totalAmountMinor, row.currency)}
                      </TableCell>
                      <TableCell className="text-right">
                        <Link
                          href={`/finance/transactions/${encodeURIComponent(row.transactionId)}`}
                          className="inline-flex h-7 items-center rounded-md border bg-card px-2.5 text-caption font-medium text-foreground hover:bg-muted/60"
                        >
                          View lines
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
                  Page {currentPage} of {totalPages} ({total} total)
                </span>
                <div className="flex items-center gap-2">
                  {currentPage > 1 ? (
                    <Link
                      href={transactionsHref({
                        q: q || undefined,
                        from,
                        to,
                        type,
                        status,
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
                      href={transactionsHref({
                        q: q || undefined,
                        from,
                        to,
                        type,
                        status,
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
