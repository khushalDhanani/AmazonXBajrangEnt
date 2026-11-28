import {
  listFinanceOrders,
  listFinancesSyncStatus,
  listSkuCostsCatalog,
  type FinanceFilterStatus,
  type FinanceOrderRow,
} from "@amazonxbaj/db";
import {
  AlertCircle,
  Clock,
  Hourglass,
  IndianRupee,
  ReceiptIndianRupee,
  Search,
  Wallet,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { EmptyState } from "@/components/empty-state";
import { FinanceTabs } from "@/components/finance-tabs";
import { PageHeader } from "@/components/page-header";
import { PageSizeSelect } from "@/components/page-size-select";
import { RefreshButton } from "@/components/refresh-button";
import { SkuCostsTable, type SkuCostRowView } from "@/components/sku-costs-table";
import { StatCard } from "@/components/stat-card";
import { StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  FINANCE_FILTER_STATUSES,
  financeHref,
  formatPaiseInput,
  hasActiveFinanceFilters,
  parseFinancePageState,
  PROFIT_UNAVAILABLE_LABELS,
  toFinanceOrdersQuery,
  type FinancePageState,
} from "@/lib/finance-query";
import { formatDateTime, formatStoredAmount, formatText } from "@/lib/format";
import { PAGE_SIZES } from "@/lib/orders-query";
import { getDb } from "@/server/db";

export const metadata: Metadata = { title: "Finance · Amazon India Seller Dashboard" };

const FINANCE_STATUS_LABELS: Record<FinanceFilterStatus, string> = {
  all: "All orders",
  settled: "Posted / Deferred",
  pending: "Pending finances",
  missing_costs: "Missing SKU costs",
};

function FinanceStatusBadge({ status }: { status: FinanceOrderRow["finance"]["status"] }) {
  switch (status) {
    case "posted":
      return <Badge variant="success">Posted</Badge>;
    case "deferred":
      return <Badge variant="info">Deferred</Badge>;
    case "pending":
      return <Badge variant="warning">Pending</Badge>;
    case "not_applicable":
      return <Badge variant="neutral">Not applicable</Badge>;
  }
}

function FinanceFilters({ state }: { state: FinancePageState }) {
  return (
    <form
      method="get"
      action="/finance"
      role="search"
      aria-label="Filter finance orders"
      className="flex min-w-0 flex-wrap items-end gap-2.5 rounded-xl border bg-card p-3 shadow-xs"
    >
      <div className="grid w-full gap-1 sm:min-w-56 sm:flex-1">
        <label htmlFor="finance-search" className="text-caption font-medium">
          Search
        </label>
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            id="finance-search"
            name="q"
            type="search"
            defaultValue={state.q ?? ""}
            placeholder="Search order ID, SKU or ASIN"
            className="h-touch pl-9 md:h-8"
          />
        </div>
      </div>
      <div className="grid gap-1">
        <label htmlFor="finance-from" className="text-caption font-medium">
          Purchased from
        </label>
        <Input
          id="finance-from"
          name="from"
          type="date"
          defaultValue={state.from ?? ""}
          className="h-touch md:h-8"
        />
      </div>
      <div className="grid gap-1">
        <label htmlFor="finance-to" className="text-caption font-medium">
          Purchased to
        </label>
        <Input
          id="finance-to"
          name="to"
          type="date"
          defaultValue={state.to ?? ""}
          className="h-touch md:h-8"
        />
      </div>
      <div className="grid gap-1">
        <label htmlFor="finance-status" className="text-caption font-medium">
          Finance status
        </label>
        <Select name="status" defaultValue={state.status}>
          <SelectTrigger id="finance-status" className="h-touch w-full sm:w-44 md:h-8">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FINANCE_FILTER_STATUSES.map((status) => (
              <SelectItem key={status} value={status}>
                {FINANCE_STATUS_LABELS[status]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <input type="hidden" name="size" value={state.size} />
      <div className="flex gap-2">
        <Button type="submit" className="h-touch md:h-8">
          Apply
        </Button>
        {hasActiveFinanceFilters(state) ? (
          <Button asChild variant="ghost" className="h-touch md:h-8">
            <Link
              href={financeHref(state, {
                from: null,
                to: null,
                status: "all",
                q: null,
                page: 1,
              })}
            >
              Clear filters
            </Link>
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function FinancePagination({
  state,
  total,
  shown,
}: {
  state: FinancePageState;
  total: number;
  shown: number;
}) {
  const first = total === 0 || shown === 0 ? 0 : (state.page - 1) * state.size + 1;
  const last = first === 0 ? 0 : first + shown - 1;
  const hasPrevious = state.page > 1;
  const hasNext = state.page * state.size < total;
  const sizeHrefs = Object.fromEntries(
    PAGE_SIZES.map((size) => [String(size), financeHref(state, { size, page: 1 })]),
  );

  return (
    <nav
      aria-label="Finance orders pages"
      className="flex flex-wrap items-center justify-between gap-3"
    >
      <p className="text-body text-muted-foreground">
        {first === 0 ? `0 of ${total} orders` : `Showing ${first}–${last} of ${total} orders`}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <PageSizeSelect value={state.size} hrefs={sizeHrefs} />
        {hasPrevious ? (
          <Button asChild variant="outline" className="h-touch md:h-8">
            <Link href={financeHref(state, { page: state.page - 1 })}>Previous</Link>
          </Button>
        ) : (
          <Button variant="outline" disabled className="h-touch md:h-8">
            Previous
          </Button>
        )}
        {hasNext ? (
          <Button asChild variant="outline" className="h-touch md:h-8">
            <Link href={financeHref(state, { page: state.page + 1 })}>Next</Link>
          </Button>
        ) : (
          <Button variant="outline" disabled className="h-touch md:h-8">
            Next
          </Button>
        )}
      </div>
    </nav>
  );
}

export default async function FinancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const state = parseFinancePageState(await searchParams);
  const db = getDb();

  const [financeData, syncStatus, skuCatalog] = await Promise.all([
    listFinanceOrders(db, toFinanceOrdersQuery(state)),
    listFinancesSyncStatus(db),
    listSkuCostsCatalog(db),
  ]);

  const { aggregates } = financeData;
  const filtered = hasActiveFinanceFilters(state);

  const skuCostViews: SkuCostRowView[] = skuCatalog.rows.map((row) => ({
    sellerAccountId: row.sellerAccountId,
    sellerAccountName: row.sellerAccountName,
    sku: row.sku,
    asin: row.asin,
    title: row.title,
    cogsInput: formatPaiseInput(row.cogsMinor),
    packagingInput: formatPaiseInput(row.packagingMinor),
    updatedAtLabel: row.updatedAt ? formatDateTime(row.updatedAt.toISOString()) : null,
  }));

  const netProfitDescription =
    aggregates.postedOrdersCount === 0
      ? "No orders with posted finances yet"
      : aggregates.postedMissingProfitCount > 0
        ? `Missing SKU costs for ${aggregates.postedMissingProfitCount} posted order(s)`
        : `Posted settlement minus your SKU costs, ${aggregates.postedOrdersCount} order(s)`;

  const netSettlementDescription =
    aggregates.postedOrdersCount === 0
      ? "No posted orders yet; Finances data can lag up to 48 hours"
      : `Amazon, posted transactions only, ${aggregates.postedOrdersCount} order(s)`;

  const ordersContent = (
    <>
      <FinanceFilters state={state} />

      {financeData.total === 0 && !filtered ? (
        <EmptyState
          title="No orders synced yet"
          description="Orders and financial settlements appear here after the worker syncs."
        />
      ) : financeData.total === 0 ? (
        <EmptyState
          title="No orders match these filters"
          description="Change or clear the filters to see more orders."
          action={
            <Button asChild variant="outline" className="h-touch md:h-8">
              <Link
                href={financeHref(state, {
                  from: null,
                  to: null,
                  status: "all",
                  q: null,
                  page: 1,
                })}
              >
                Clear filters
              </Link>
            </Button>
          }
        />
      ) : (
        <section aria-label="Orders and finance" className="space-y-3">
          <Table containerClassName="max-h-[calc(100svh-18rem)] min-h-48 overflow-auto rounded-xl border bg-card shadow-xs">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead colSpan={4} className="bg-card">
                  Order (Amazon Orders API)
                </TableHead>
                <TableHead colSpan={7} className="border-l bg-card">
                  Amazon Finances API transactions
                </TableHead>
                <TableHead colSpan={5} className="border-l bg-card">
                  Your SKU costs and derived profit (not Amazon data)
                </TableHead>
              </TableRow>
              <TableRow className="hover:bg-transparent">
                <TableHead className="sticky top-0 z-10 bg-card">Order ID</TableHead>
                <TableHead className="sticky top-0 z-10 bg-card">Purchase date</TableHead>
                <TableHead className="sticky top-0 z-10 bg-card">Order status</TableHead>
                <TableHead className="sticky top-0 z-10 bg-card">Finance</TableHead>
                <TableHead className="sticky top-0 z-10 border-l bg-card text-right">
                  Product charges
                </TableHead>
                <TableHead className="sticky top-0 z-10 bg-card text-right">Tax</TableHead>
                <TableHead className="sticky top-0 z-10 bg-card text-right">TCS</TableHead>
                <TableHead className="sticky top-0 z-10 bg-card text-right">Amazon fees</TableHead>
                <TableHead className="sticky top-0 z-10 bg-card text-right">Promotions</TableHead>
                <TableHead className="sticky top-0 z-10 bg-card text-right">
                  Other / unclassified
                </TableHead>
                <TableHead className="sticky top-0 z-10 bg-card text-right">
                  Net settlement
                </TableHead>
                <TableHead className="sticky top-0 z-10 border-l bg-card text-right">
                  COGS
                </TableHead>
                <TableHead className="sticky top-0 z-10 bg-card text-right">Packaging</TableHead>
                <TableHead className="sticky top-0 z-10 bg-card text-right">GST</TableHead>
                <TableHead className="sticky top-0 z-10 bg-card text-right">Total cost</TableHead>
                <TableHead className="sticky top-0 z-10 bg-card text-right">Net profit</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {financeData.rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="font-mono text-caption font-semibold">
                    <Link
                      href={`/orders/${row.id}`}
                      className="rounded-sm text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      {row.amazonOrderId}
                    </Link>
                  </TableCell>
                  <TableCell>{formatDateTime(row.createdTime.toISOString())}</TableCell>
                  <TableCell>
                    {row.displayStatus ? (
                      <StatusBadge kind="order" status={row.displayStatus} />
                    ) : (
                      formatText(null)
                    )}
                  </TableCell>
                  <TableCell>
                    <FinanceStatusBadge status={row.finance.status} />
                  </TableCell>
                  <TableCell className="border-l text-right">
                    {formatStoredAmount(row.finance.productChargesMinor, row.finance.currency)}
                  </TableCell>
                  <TableCell className="text-right">
                    {formatStoredAmount(row.finance.taxMinor, row.finance.currency)}
                  </TableCell>
                  <TableCell className="text-right">
                    {formatStoredAmount(row.finance.tcsMinor, row.finance.currency)}
                  </TableCell>
                  <TableCell className="text-right">
                    {formatStoredAmount(row.finance.amazonFeesMinor, row.finance.currency)}
                  </TableCell>
                  <TableCell className="text-right">
                    {formatStoredAmount(row.finance.promoRebatesMinor, row.finance.currency)}
                  </TableCell>
                  <TableCell className="text-right">
                    {formatStoredAmount(row.finance.otherChargesMinor, row.finance.currency)}
                  </TableCell>
                  <TableCell className="text-right font-medium">
                    {formatStoredAmount(row.finance.netSettlementMinor, row.finance.currency)}
                    {row.finance.status === "deferred" ? (
                      <span className="block text-caption font-normal text-muted-foreground">
                        Not yet released
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="border-l text-right">
                    {formatStoredAmount(
                      row.costAndProfit.totalCogsMinor,
                      row.costAndProfit.currency,
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    {formatStoredAmount(
                      row.costAndProfit.totalPackagingMinor,
                      row.costAndProfit.currency,
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    {formatStoredAmount(
                      row.costAndProfit.totalGstMinor,
                      row.costAndProfit.currency,
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    {formatStoredAmount(
                      row.costAndProfit.totalCostMinor,
                      row.costAndProfit.currency,
                    )}
                  </TableCell>
                  <TableCell className="text-right font-semibold">
                    {row.costAndProfit.profitUnavailableReason === null ? (
                      formatStoredAmount(
                        row.costAndProfit.netProfitMinor,
                        row.costAndProfit.currency,
                      )
                    ) : (
                      <span className="font-normal text-muted-foreground">
                        {PROFIT_UNAVAILABLE_LABELS[row.costAndProfit.profitUnavailableReason]}
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <FinancePagination
            state={state}
            total={financeData.total}
            shown={financeData.rows.length}
          />
        </section>
      )}

      {aggregates.unclassifiedTotals.length > 0 ? (
        <Card size="sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lead">
              <AlertCircle aria-hidden="true" className="size-4 text-status-warning-fg" />
              Unclassified breakdown lines
            </CardTitle>
            <CardDescription>
              Amazon breakdown types not yet mapped to a category appear under &ldquo;Other /
              unclassified&rdquo; and remain included in each order&rsquo;s net amount (posted and
              deferred orders).
            </CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {aggregates.unclassifiedTotals.map((item) => (
                <div
                  key={`${item.currency}-${item.breakdownType}`}
                  className="rounded-lg border bg-muted/40 px-3 py-2"
                >
                  <dt className="font-mono text-caption text-muted-foreground">
                    {item.breakdownType}
                  </dt>
                  <dd className="mt-0.5 text-body font-semibold">
                    {formatStoredAmount(item.amountMinor, item.currency)}
                  </dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
      ) : null}
    </>
  );

  return (
    <>
      <PageHeader
        title="Finance"
        description={
          <ul className="space-y-0.5">
            {syncStatus.length === 0 ? (
              <li>No seller account yet. Run pnpm db:seed, then start the worker.</li>
            ) : (
              syncStatus.map((status) => (
                <li key={status.sellerAccountId}>
                  {status.sellerAccountName}: last successful finances sync{" "}
                  {status.lastSuccessAt
                    ? formatDateTime(status.lastSuccessAt.toISOString())
                    : "never"}
                  {status.lastError ? (
                    <span className="text-status-danger-fg">
                      {" "}
                      · most recent sync attempt failed (see worker logs)
                    </span>
                  ) : null}
                </li>
              ))
            )}
          </ul>
        }
        actions={<RefreshButton />}
      />

      <section
        aria-label="Finance metrics"
        className="grid gap-gutter sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5"
      >
        <StatCard
          label="Net settlement"
          value={formatStoredAmount(aggregates.netSettlementMinor, aggregates.currency)}
          description={netSettlementDescription}
          icon={Wallet}
        />
        <StatCard
          label="Deferred"
          value={formatStoredAmount(aggregates.deferredNetMinor, aggregates.deferredCurrency)}
          description={
            aggregates.deferredOrdersCount > 0
              ? `Amazon, not yet released, ${aggregates.deferredOrdersCount} order(s)`
              : "No deferred orders"
          }
          icon={Hourglass}
        />
        <StatCard
          label="Amazon fees"
          value={formatStoredAmount(aggregates.amazonFeesMinor, aggregates.currency)}
          description={
            aggregates.postedOrdersCount > 0
              ? `Posted transactions, ${aggregates.postedOrdersCount} order(s)`
              : "No posted orders yet"
          }
          icon={ReceiptIndianRupee}
        />
        <StatCard
          label="Net profit"
          value={formatStoredAmount(aggregates.netProfitMinor, aggregates.currency)}
          description={netProfitDescription}
          icon={IndianRupee}
        />
        <StatCard
          label="Fees pending"
          value={String(aggregates.pendingOrdersCount)}
          description="Non-cancelled orders awaiting transactions"
          icon={Clock}
        />
      </section>

      <FinanceTabs
        initialTab={state.tab}
        ordersContent={ordersContent}
        costsContent={<SkuCostsTable rows={skuCostViews} accounts={skuCatalog.accounts} />}
      />
    </>
  );
}
