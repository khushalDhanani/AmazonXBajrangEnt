import {
  listFinanceOrders,
  listFinancesSyncStatus,
  type FinanceFilterStatus,
  type FinanceOrderRow,
} from "@amazonxbaj/db";
import { IST_OFFSET_MS } from "@amazonxbaj/shared";
import { AlertCircle, Clock, Hourglass, ReceiptIndianRupee, Search, Wallet } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { EmptyState } from "@/components/empty-state";
import { FinanceTable, type FinanceTableRowView } from "@/components/finance-table";
import { PageHeader } from "@/components/page-header";
import { PageSizeSelect } from "@/components/page-size-select";
import { RefreshButton } from "@/components/refresh-button";
import { StatCard } from "@/components/stat-card";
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
  FINANCE_FILTER_STATUSES,
  financeHref,
  hasActiveFinanceFilters,
  parseFinancePageState,
  toFinanceOrdersQuery,
  type FinancePageState,
} from "@/lib/finance-query";
import { formatDateTime, formatStoredAmount } from "@/lib/format";
import { PAGE_SIZES } from "@/lib/orders-query";
import { getDb } from "@/server/db";
import { requirePageSession, resolveActiveSellerAccount } from "@/server/session";

export const metadata: Metadata = { title: "Finance · Amazon India Seller Dashboard" };

const FINANCE_STATUS_LABELS: Record<FinanceFilterStatus, string> = {
  all: "All orders",
  settled: "Posted / Deferred",
  pending: "Pending finances",
};

const DAY_MS = 24 * 60 * 60 * 1000;

function istDateString(utcMs: number): string {
  return new Date(utcMs + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function toTableRow(row: FinanceOrderRow): FinanceTableRowView {
  return {
    id: row.id,
    amazonOrderId: row.amazonOrderId,
    purchaseDateIso: row.createdTime.toISOString(),
    purchaseDateLabel: formatDateTime(row.createdTime.toISOString()),
    displayStatus: row.displayStatus,
    financeStatus: row.finance.status,
    productChargesMinor:
      row.finance.productChargesMinor === null ? null : row.finance.productChargesMinor.toString(),
    productChargesFormatted: formatStoredAmount(
      row.finance.productChargesMinor,
      row.finance.currency,
    ),
    taxFormatted: formatStoredAmount(row.finance.taxMinor, row.finance.currency),
    tcsFormatted: formatStoredAmount(row.finance.tcsMinor, row.finance.currency),
    amazonFeesMinor:
      row.finance.amazonFeesMinor === null ? null : row.finance.amazonFeesMinor.toString(),
    amazonFeesFormatted: formatStoredAmount(row.finance.amazonFeesMinor, row.finance.currency),
    promoRebatesFormatted: formatStoredAmount(row.finance.promoRebatesMinor, row.finance.currency),
    otherChargesFormatted: formatStoredAmount(row.finance.otherChargesMinor, row.finance.currency),
    netSettlementMinor:
      row.finance.netSettlementMinor === null ? null : row.finance.netSettlementMinor.toString(),
    netSettlementFormatted: formatStoredAmount(
      row.finance.netSettlementMinor,
      row.finance.currency,
    ),
  };
}

function FinanceFilters({ state, nowMs }: { state: FinancePageState; nowMs: number }) {
  const todayIst = istDateString(nowMs);
  const last7Ist = istDateString(nowMs - 6 * DAY_MS);
  const last30Ist = istDateString(nowMs - 29 * DAY_MS);
  const monthStartIst = `${todayIst.slice(0, 7)}-01`;

  const presets = [
    { label: "Last 7 days", from: last7Ist, to: todayIst },
    { label: "Last 30 days", from: last30Ist, to: todayIst },
    { label: "This month", from: monthStartIst, to: todayIst },
  ];

  return (
    <form
      method="get"
      action="/finance"
      role="search"
      aria-label="Filter finance orders"
      className="space-y-2.5 rounded-xl border bg-card p-3 shadow-xs"
    >
      <div className="flex min-w-0 flex-wrap items-end gap-2.5">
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
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-caption">
        <span className="text-muted-foreground">Quick dates:</span>
        {presets.map((preset) => {
          const active = state.from === preset.from && state.to === preset.to;
          return (
            <Button
              key={preset.label}
              asChild
              variant={active ? "secondary" : "ghost"}
              size="sm"
              className="h-7 px-2 text-caption"
            >
              <Link href={financeHref(state, { from: preset.from, to: preset.to, page: 1 })}>
                {preset.label}
              </Link>
            </Button>
          );
        })}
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
  const nowMs = new Date().getTime();
  const session = await requirePageSession();
  const state = parseFinancePageState(await searchParams);
  const db = getDb();
  const { activeAccount } = await resolveActiveSellerAccount(db, session);

  const [financeData, syncStatus] = activeAccount
    ? await Promise.all([
        listFinanceOrders(db, {
          ...toFinanceOrdersQuery(state),
          sellerAccountId: activeAccount.id,
        }),
        listFinancesSyncStatus(db, activeAccount.id),
      ])
    : [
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
      ];

  const { aggregates } = financeData;
  const filtered = hasActiveFinanceFilters(state);

  const netSettlementDescription =
    aggregates.postedOrdersCount === 0
      ? "No posted orders yet; Finances data can lag up to 48 hours"
      : `Amazon, posted transactions only, ${aggregates.postedOrdersCount} order(s)`;

  const settledHref = financeHref(state, {
    status: state.status === "settled" ? "all" : "settled",
    page: 1,
  });
  const pendingHref = financeHref(state, {
    status: state.status === "pending" ? "all" : "pending",
    page: 1,
  });

  const ordersContent = (
    <>
      <FinanceFilters state={state} nowMs={nowMs} />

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
          <FinanceTable rows={financeData.rows.map(toTableRow)} />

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
                  <dd className="mt-0.5 text-body font-semibold tabular-nums">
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
        className="grid gap-gutter sm:grid-cols-2 xl:grid-cols-4"
      >
        <StatCard
          label="Net settlement"
          value={formatStoredAmount(aggregates.netSettlementMinor, aggregates.currency)}
          description={netSettlementDescription}
          icon={Wallet}
          href={settledHref}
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
          href={settledHref}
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
          href={settledHref}
        />
        <StatCard
          label="Fees pending"
          value={activeAccount ? String(aggregates.pendingOrdersCount) : undefined}
          description={
            activeAccount ? "Non-cancelled orders awaiting transactions" : "No seller account yet"
          }
          icon={Clock}
          href={pendingHref}
        />
      </section>

      <div className="space-y-4">{ordersContent}</div>
    </>
  );
}
