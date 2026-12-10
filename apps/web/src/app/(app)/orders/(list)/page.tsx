import {
  countOrderSyncFailures,
  getOrderSummaryCounts,
  InvalidOrderCursorError,
  listOrderChannels,
  listOrderMarketplaces,
  listOrderPrograms,
  listOrders,
  listOrdersSyncStatus,
  type OrderSummaryCounts,
  type OrderSyncFailureCounts,
} from "@amazonxbaj/db";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { EmptyState } from "@/components/empty-state";
import { OrdersFilters } from "@/components/orders/orders-filters";
import { formatChannelLabel, formatRelativeAge } from "@/components/orders/orders-labels";
import { OrdersSummaryCards } from "@/components/orders/orders-summary-cards";
import {
  deriveAttentionInfo,
  deriveShipmentIndicator,
} from "@/components/orders/shipment-intelligence";
import {
  OrdersTable,
  type ColumnSort,
  type OrderColumnKey,
  type OrdersTableRow,
} from "@/components/orders-table";
import { PageHeader } from "@/components/page-header";
import { PageSizeSelect } from "@/components/page-size-select";
import { RefreshButton } from "@/components/refresh-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDateTime, formatStoredAmount, formatText } from "@/lib/format";
import {
  buildOrdersDatePresets,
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
import { marketplaceDisplayName } from "@/server/marketplace";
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

function toTableRow(order: OrderListRow, nowIso: string): OrdersTableRow {
  const lastUpdatedIso = order.lastUpdatedTime.toISOString();
  const shipByLatestIso = order.shipByLatest ? order.shipByLatest.toISOString() : null;
  return {
    id: order.id,
    orderId: order.amazonOrderId,
    purchaseDate: formatDateTime(order.createdTime.toISOString()),
    status: order.displayStatus,
    channel: formatChannelLabel(order.fulfilledBy),
    marketplaceName: formatText(marketplaceDisplayName(order.marketplaceId)),
    marketplaceId: order.marketplaceId,
    itemsCountLabel: order.unitsOrdered === null ? formatText(null) : String(order.unitsOrdered),
    itemsPreview: order.itemsPreview,
    total: formatStoredAmount(order.grandTotalMinor, order.currency),
    programs: order.programs ?? [],
    packagesPreview: order.packagesPreview,
    shipmentIndicator: deriveShipmentIndicator(
      order.packagesPreview,
      order.fulfillmentStatus,
      order.displayStatus,
    ),
    attentionInfo: deriveAttentionInfo({
      fulfillmentStatus: order.fulfillmentStatus,
      displayStatus: order.displayStatus,
      fulfilledBy: order.fulfilledBy,
      shipByLatestIso,
      packages: order.packagesPreview,
      nowIso,
    }),
    lastUpdated: formatDateTime(lastUpdatedIso),
    lastUpdatedRelative: formatRelativeAge(lastUpdatedIso, nowIso),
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
  const [list, summaryCounts, syncStatus, marketplaces, channels, programs, syncFailures] =
    activeAccount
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
              program: state.program ?? undefined,
              search: state.q ?? undefined,
            },
            now,
          ),
          listOrdersSyncStatus(db, activeAccount.id),
          listOrderMarketplaces(db, activeAccount.id),
          listOrderChannels(db, activeAccount.id),
          listOrderPrograms(db, activeAccount.id),
          countOrderSyncFailures(db, activeAccount.id),
        ])
      : [
          { rows: [], total: 0, nextCursor: null, prevCursor: null },
          emptyCounts,
          [],
          [],
          [],
          [],
          null,
        ];
  const filtered = hasActiveFilters(state);
  const marketplaceOptions = marketplaces.map((id) => ({
    value: id,
    label: marketplaceDisplayName(id) ?? id,
  }));
  const currentListHref = ordersHref(state);
  const nowIso = now.toISOString();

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

      <OrdersFilters
        state={state}
        marketplaces={marketplaceOptions}
        channels={channels}
        programs={programs}
        presets={buildOrdersDatePresets(now)}
      />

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
                  program: null,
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
          <OrdersTable
            rows={list.rows.map((order) => toTableRow(order, nowIso))}
            sorts={columnSorts(state)}
            returnTo={currentListHref}
            totalCount={list.total}
          />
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
