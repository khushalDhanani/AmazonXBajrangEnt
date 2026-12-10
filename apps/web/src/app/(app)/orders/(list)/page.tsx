import {
  countOrderSyncFailures,
  getOrderSummaryCounts,
  InvalidOrderCursorError,
  listOrderMarketplaces,
  listOrders,
  listOrdersSyncStatus,
  type OrderSummaryCounts,
  type OrderSyncFailureCounts,
} from "@amazonxbaj/db";
import { Search } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { EmptyState } from "@/components/empty-state";
import { OrdersSummaryCards } from "@/components/orders/orders-summary-cards";
import {
  OrdersTable,
  type ColumnSort,
  type OrderColumnKey,
  type OrdersTableRow,
} from "@/components/orders-table";
import { PageHeader } from "@/components/page-header";
import { PageSizeSelect } from "@/components/page-size-select";
import { RefreshButton } from "@/components/refresh-button";
import {
  DERIVED_ORDER_STATUSES,
  getStatusPresentation,
  ORDER_STATUSES,
} from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatDateTime, formatStoredAmount, formatText } from "@/lib/format";
import {
  ALL,
  FULFILLED_BY_OPTIONS,
  hasActiveFilters,
  ordersHref,
  PAGE_SIZES,
  parseOrdersPageState,
  sortHref,
  toOrderListQuery,
  type OrdersPageState,
} from "@/lib/orders-query";
import { getServerNow } from "@/server/clock";
import { getDb } from "@/server/db";
import { requirePageSession, resolveActiveSellerAccount } from "@/server/session";
import type { OrderListRow, OrderSortField } from "@amazonxbaj/db";

export const metadata: Metadata = { title: "Orders · Amazon India Seller Dashboard" };

/** Table columns that map to a database sort field. */
const SORTABLE: Partial<Record<"orderId" | OrderColumnKey, OrderSortField>> = {
  orderId: "amazonOrderId",
  purchaseDate: "createdTime",
  status: "fulfillmentStatus",
  total: "grandTotal",
  lastUpdated: "lastUpdatedTime",
};

function toTableRow(order: OrderListRow): OrdersTableRow {
  return {
    id: order.id,
    orderId: order.amazonOrderId,
    purchaseDate: formatDateTime(order.createdTime.toISOString()),
    status: order.displayStatus,
    channel: formatText(order.fulfilledBy),
    marketplace: formatText(order.marketplaceId),
    items: order.unitsOrdered === null ? formatText(null) : String(order.unitsOrdered),
    total: formatStoredAmount(order.grandTotalMinor, order.currency),
    programs: order.programs ?? [],
    tracking:
      order.trackingNumbers.length > 0 ? order.trackingNumbers.join(", ") : formatText(null),
    lastUpdated: formatDateTime(order.lastUpdatedTime.toISOString()),
  };
}

function columnSorts(state: OrdersPageState): Partial<Record<string, ColumnSort>> {
  return Object.fromEntries(
    Object.entries(SORTABLE).map(([column, field]) => [
      column,
      {
        href: sortHref(state, field),
        direction:
          state.sort === field ? (state.dir === "asc" ? "ascending" : "descending") : "none",
      } satisfies ColumnSort,
    ]),
  );
}

function FilterSelect({
  id,
  name,
  label,
  value,
  allLabel,
  options,
}: {
  id: string;
  name: string;
  label: string;
  value: string | null;
  allLabel: string;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className="text-caption font-medium">
        {label}
      </label>
      <Select name={name} defaultValue={value ?? ALL}>
        <SelectTrigger id={id} className="h-touch w-full md:h-8 sm:w-44">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{allLabel}</SelectItem>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function OrderFilters({ state, marketplaces }: { state: OrdersPageState; marketplaces: string[] }) {
  return (
    <form
      method="get"
      action="/orders"
      role="search"
      aria-label="Filter orders"
      className="flex min-w-0 flex-wrap items-end gap-2.5 rounded-xl border bg-card p-3 shadow-xs"
    >
      <div className="grid w-full gap-1 sm:min-w-56 sm:flex-1">
        <label htmlFor="orders-search" className="text-caption font-medium">
          Search
        </label>
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            id="orders-search"
            name="q"
            type="search"
            defaultValue={state.q ?? ""}
            placeholder="Search order ID, SKU or ASIN"
            className="h-touch pl-9 md:h-8"
          />
        </div>
      </div>
      <div className="grid gap-1">
        <label htmlFor="orders-from" className="text-caption font-medium">
          Purchased from
        </label>
        <Input
          id="orders-from"
          name="from"
          type="date"
          defaultValue={state.from ?? ""}
          className="h-touch md:h-8"
        />
      </div>
      <div className="grid gap-1">
        <label htmlFor="orders-to" className="text-caption font-medium">
          Purchased to
        </label>
        <Input
          id="orders-to"
          name="to"
          type="date"
          defaultValue={state.to ?? ""}
          className="h-touch md:h-8"
        />
      </div>
      <FilterSelect
        id="orders-marketplace"
        name="marketplace"
        label="Marketplace"
        value={state.marketplace}
        allLabel="All marketplaces"
        options={marketplaces.map((id) => ({ value: id, label: id }))}
      />
      <FilterSelect
        id="orders-status"
        name="status"
        label="Status"
        value={state.status}
        allLabel="All statuses"
        options={[...ORDER_STATUSES, ...DERIVED_ORDER_STATUSES].map((status) => ({
          value: status,
          label: getStatusPresentation("order", status).label,
        }))}
      />
      <FilterSelect
        id="orders-channel"
        name="channel"
        label="Channel"
        value={state.channel}
        allLabel="All channels"
        options={FULFILLED_BY_OPTIONS.map((channel) => ({ value: channel, label: channel }))}
      />
      {/* Keep the current sort, attention filter, and page size; any filter change starts again at page 1. */}
      {state.sort !== "createdTime" ? <input type="hidden" name="sort" value={state.sort} /> : null}
      {state.dir !== "desc" ? <input type="hidden" name="dir" value={state.dir} /> : null}
      {state.attention ? <input type="hidden" name="attention" value={state.attention} /> : null}
      <input type="hidden" name="size" value={state.size} />
      <div className="flex gap-2">
        <Button type="submit" className="h-touch md:h-8">
          Apply
        </Button>
        {hasActiveFilters(state) ? (
          <Button asChild variant="ghost" className="h-touch md:h-8">
            <Link
              href={ordersHref(state, {
                from: null,
                to: null,
                marketplace: null,
                status: null,
                attention: null,
                channel: null,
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

function Pagination({
  state,
  total,
  shown,
  nextCursor,
  prevCursor,
}: {
  state: OrdersPageState;
  total: number;
  shown: number;
  nextCursor: string | null;
  prevCursor: string | null;
}) {
  const first = total === 0 || shown === 0 ? 0 : (state.page - 1) * state.size + 1;
  const last = first === 0 ? 0 : first + shown - 1;
  const hasPrevious = state.page > 1 || Boolean(state.after) || Boolean(prevCursor);
  const hasNext = Boolean(nextCursor) && state.page * state.size < total;
  const sizeHrefs = Object.fromEntries(
    PAGE_SIZES.map((size) => [String(size), ordersHref(state, { size, page: 1 })]),
  );
  const prevHref =
    state.page <= 2 || !prevCursor
      ? ordersHref(state, { page: 1, after: null, before: null })
      : ordersHref(state, { page: state.page - 1, after: null, before: prevCursor });
  const nextHref = ordersHref(state, {
    page: state.page + 1,
    after: nextCursor,
    before: null,
  });

  return (
    <nav aria-label="Orders pages" className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-body text-muted-foreground">
        {first === 0 ? `0 of ${total} orders` : `Showing ${first}–${last} of ${total} orders`}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <PageSizeSelect value={state.size} hrefs={sizeHrefs} />
        {hasPrevious ? (
          <Button asChild variant="outline" className="h-touch md:h-8">
            <Link href={prevHref}>Previous</Link>
          </Button>
        ) : (
          <Button variant="outline" disabled className="h-touch md:h-8">
            Previous
          </Button>
        )}
        {hasNext ? (
          <Button asChild variant="outline" className="h-touch md:h-8">
            <Link href={nextHref}>Next</Link>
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

async function loadOrdersListSafe(
  db: ReturnType<typeof getDb>,
  state: OrdersPageState,
  sellerAccountId: string,
  now: Date,
) {
  try {
    return await listOrders(db, { ...toOrderListQuery(state), sellerAccountId, now });
  } catch (error: unknown) {
    if (error instanceof InvalidOrderCursorError) {
      const resetState: OrdersPageState = { ...state, page: 1, after: null, before: null };
      return listOrders(db, { ...toOrderListQuery(resetState), sellerAccountId, now });
    }
    throw error;
  }
}

/** Dead-letter orders in words, e.g. "2 orders quarantined (skipped until Amazon updates them)". */
function syncFailureText({ quarantined, retrying }: OrderSyncFailureCounts): string {
  const orders = (n: number) => `${n} ${n === 1 ? "order" : "orders"}`;
  return [
    quarantined > 0
      ? `${orders(quarantined)} quarantined (skipped until Amazon updates ${quarantined === 1 ? "it" : "them"})`
      : null,
    retrying > 0 ? `${orders(retrying)} failed to sync and will be retried` : null,
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");
}

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Orders come from the database that the worker keeps in sync; render per request.
  await connection();
  const session = await requirePageSession();
  const state = parseOrdersPageState(await searchParams);
  const db = getDb();
  const now = getServerNow();
  const { activeAccount } = await resolveActiveSellerAccount(db, session);
  const emptyCounts: OrderSummaryCounts = {
    all: 0,
    unshipped: 0,
    shipped: 0,
    cancelled: 0,
    needsAttention: 0,
  };
  const [list, summaryCounts, syncStatus, marketplaces, syncFailures] = activeAccount
    ? await Promise.all([
        loadOrdersListSafe(db, state, activeAccount.id, now),
        getOrderSummaryCounts(
          db,
          {
            sellerAccountId: activeAccount.id,
            createdFrom: toOrderListQuery(state).createdFrom,
            createdBefore: toOrderListQuery(state).createdBefore,
            marketplaceId: state.marketplace ?? undefined,
            fulfilledBy: state.channel ?? undefined,
            search: state.q ?? undefined,
          },
          now,
        ),
        listOrdersSyncStatus(db, activeAccount.id),
        listOrderMarketplaces(db, activeAccount.id),
        countOrderSyncFailures(db, activeAccount.id),
      ])
    : [{ rows: [], total: 0, nextCursor: null, prevCursor: null }, emptyCounts, [], [], null];
  const filtered = hasActiveFilters(state);

  return (
    <>
      <PageHeader
        title="Orders"
        description={
          <div className="space-y-1.5">
            <p>
              Monitor synced Amazon India orders, fulfillment progress, and items needing attention.
            </p>
            <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption">
              {syncStatus.length === 0 ? (
                <li>No seller account yet. Run pnpm db:seed, then start the worker.</li>
              ) : (
                syncStatus.map((status) => (
                  <li key={status.sellerAccountId} className="flex flex-wrap items-center gap-1.5">
                    <Badge
                      variant={
                        status.lastError ? "danger" : status.lastSuccessAt ? "success" : "neutral"
                      }
                    >
                      {status.lastError
                        ? "Sync error"
                        : status.lastSuccessAt
                          ? "Synced"
                          : "Never synced"}
                    </Badge>
                    <span>
                      {status.sellerAccountName}: last successful sync{" "}
                      {status.lastSuccessAt
                        ? formatDateTime(status.lastSuccessAt.toISOString())
                        : "never"}
                    </span>
                    {status.lastError ? (
                      <span className="text-status-danger-fg">
                        · most recent sync attempt failed (see worker logs)
                      </span>
                    ) : null}
                  </li>
                ))
              )}
              {syncFailures && (syncFailures.quarantined > 0 || syncFailures.retrying > 0) ? (
                <li className="text-status-warning-fg">{syncFailureText(syncFailures)}</li>
              ) : null}
            </ul>
          </div>
        }
        actions={
          <>
            {activeAccount ? (
              <span className="rounded-lg border bg-card px-3 py-1.5 text-body text-foreground-subtle">
                Orders: <strong className="text-foreground tabular-nums">{list.total}</strong>
              </span>
            ) : null}
            <RefreshButton />
          </>
        }
      />

      {activeAccount ? <OrdersSummaryCards state={state} counts={summaryCounts} /> : null}

      <OrderFilters state={state} marketplaces={marketplaces} />

      {list.total === 0 && !filtered ? (
        <EmptyState
          title="No orders synced yet"
          description="Orders appear here after the worker's next successful sync."
        />
      ) : list.total === 0 ? (
        <EmptyState
          title="No orders match these filters"
          description="Change or clear the filters to see more orders."
          action={
            <Button asChild variant="outline" className="h-touch md:h-8">
              <Link
                href={ordersHref(state, {
                  from: null,
                  to: null,
                  marketplace: null,
                  status: null,
                  attention: null,
                  channel: null,
                  q: null,
                  page: 1,
                })}
              >
                Clear filters
              </Link>
            </Button>
          }
        />
      ) : list.rows.length === 0 ? (
        <EmptyState
          title="No orders on this page"
          description="This page is past the last page of results."
          action={
            <Button asChild variant="outline" className="h-touch md:h-8">
              <Link href={ordersHref(state, { page: 1 })}>Go to the first page</Link>
            </Button>
          }
        />
      ) : (
        <section aria-label="Orders" className="space-y-3">
          <OrdersTable rows={list.rows.map(toTableRow)} sorts={columnSorts(state)} />
          <Pagination
            state={state}
            total={list.total}
            shown={list.rows.length}
            nextCursor={list.nextCursor}
            prevCursor={list.prevCursor}
          />
        </section>
      )}
    </>
  );
}
