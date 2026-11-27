import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  isNotNull,
  lt,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from "drizzle-orm";
import type { Database } from "./db.ts";
import {
  orderItems,
  orderPackages,
  orderReturns,
  orderProceedsLines,
  orders,
  rawPayloads,
  sellerAccounts,
  syncState,
} from "./schema.ts";

export interface OrderListRow {
  id: string;
  amazonOrderId: string;
  sellerOrderId: string | null;
  marketplaceId: string | null;
  createdTime: Date;
  lastUpdatedTime: Date;
  fulfillmentStatus: string | null;
  fulfilledBy: string | null;
  programs: string[] | null;
  lineItemCount: number;
  /** Sum of quantityOrdered over the order's items; null when no item reports a quantity. */
  unitsOrdered: number | null;
  trackingNumbers: string[];
  grandTotalMinor: bigint | null;
  currency: string | null;
  returnState: ReturnState | null;
  deliveryState: DeliveryState | null;
}

/**
 * Derived from synced returns; the stored order status is never changed. "RETURNED" needs every
 * item's returned quantity (matched on sku) to reach its known ordered quantity; any other order
 * with returns, including unknown ordered quantities, is "PARTIALLY_RETURNED".
 */
export type ReturnState = "RETURNED" | "PARTIALLY_RETURNED";
/**
 * MERCHANT orders: "DELIVERED" when every package has status DELIVERED. AMAZON (FBA) orders:
 * "UNKNOWN", because the Orders API has no delivery flag for them.
 */
export type DeliveryState = "DELIVERED" | "UNKNOWN";

/**
 * A table-qualified column reference. Drizzle omits table names in single-table selects, which
 * would make the correlated subqueries below resolve columns against the inner table.
 */
function col(table: string, column: string): SQL {
  return sql`${sql.identifier(table)}.${sql.identifier(column)}`;
}

const O = (column: string) => col("orders", column);
const I = (column: string) => col("order_items", column);
const R = (column: string) => col("order_returns", column);
const P = (column: string) => col("order_packages", column);

const returnStateSql = sql<ReturnState | null>`case
  when not exists (select 1 from "order_returns" where ${R("seller_account_id")} = ${O("seller_account_id")}
    and ${R("amazon_order_id")} = ${O("amazon_order_id")}) then null
  when exists (select 1 from "order_items" where ${I("order_id")} = ${O("id")})
    and not exists (select 1 from "order_items" where ${I("order_id")} = ${O("id")}
      and (${I("quantity_ordered")} is null or coalesce((select sum(${R("quantity")})
        from "order_returns" where ${R("seller_account_id")} = ${O("seller_account_id")}
        and ${R("amazon_order_id")} = ${O("amazon_order_id")}
        and ${R("sku")} = ${I("sku")}), 0) < ${I("quantity_ordered")}))
    then 'RETURNED'
  else 'PARTIALLY_RETURNED' end`;

const deliveryStateSql = sql<DeliveryState | null>`case
  when ${O("fulfilled_by")} = 'AMAZON' then 'UNKNOWN'
  when ${O("fulfilled_by")} = 'MERCHANT'
    and exists (select 1 from "order_packages" where ${P("order_id")} = ${O("id")})
    and not exists (select 1 from "order_packages" where ${P("order_id")} = ${O("id")}
      and ${P("status")} is distinct from 'DELIVERED') then 'DELIVERED'
  else null end`;

export interface OrderList {
  rows: OrderListRow[];
  total: number;
}

export const ORDER_SORT_FIELDS = [
  "createdTime",
  "lastUpdatedTime",
  "amazonOrderId",
  "fulfillmentStatus",
  "grandTotal",
] as const;
export type OrderSortField = (typeof ORDER_SORT_FIELDS)[number];
export type SortDirection = "asc" | "desc";

export interface OrderListQuery {
  /** Inclusive lower bound on createdTime. */
  createdFrom?: Date;
  /** Exclusive upper bound on createdTime. */
  createdBefore?: Date;
  marketplaceId?: string;
  fulfillmentStatus?: string;
  fulfilledBy?: string;
  /** Case-insensitive substring of the Amazon order ID, seller order ID, or an item SKU or ASIN. */
  search?: string;
  sort?: OrderSortField;
  direction?: SortDirection;
  limit: number;
  offset?: number;
}

export type OrderDetail = typeof orders.$inferSelect & {
  items: (typeof orderItems.$inferSelect)[];
  proceedsLines: (typeof orderProceedsLines.$inferSelect)[];
  packages: (typeof orderPackages.$inferSelect)[];
  /** The most recently saved SP-API payload for this order (buyer data already removed). */
  rawPayload: { payload: unknown; fetchedAt: Date } | null;
  returns: (typeof orderReturns.$inferSelect)[];
  returnState: ReturnState | null;
  deliveryState: DeliveryState | null;
};

export interface OrdersSyncStatus {
  sellerAccountId: string;
  sellerAccountName: string;
  lastSuccessAt: Date | null;
  lastError: string | null;
}

const SORT_COLUMNS = {
  createdTime: orders.createdTime,
  lastUpdatedTime: orders.lastUpdatedTime,
  amazonOrderId: orders.amazonOrderId,
  fulfillmentStatus: orders.fulfillmentStatus,
  grandTotal: orders.grandTotalMinor,
} satisfies Record<OrderSortField, AnyColumn>;

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

function buildOrderFilters(query: OrderListQuery): SQL | undefined {
  const conditions: SQL[] = [];
  if (query.createdFrom) conditions.push(gte(orders.createdTime, query.createdFrom));
  if (query.createdBefore) conditions.push(lt(orders.createdTime, query.createdBefore));
  if (query.marketplaceId) conditions.push(eq(orders.marketplaceId, query.marketplaceId));
  if (query.fulfillmentStatus) {
    conditions.push(eq(orders.fulfillmentStatus, query.fulfillmentStatus));
  }
  if (query.fulfilledBy) conditions.push(eq(orders.fulfilledBy, query.fulfilledBy));

  const search = query.search?.trim();
  if (search) {
    const pattern = `%${escapeLikePattern(search)}%`;
    const searchCondition = or(
      ilike(orders.amazonOrderId, pattern),
      ilike(orders.sellerOrderId, pattern),
      sql`exists (select 1 from ${orderItems} where ${orderItems.orderId} = ${orders.id}
        and (${orderItems.sku} ilike ${pattern} or ${orderItems.asin} ilike ${pattern}))`,
    );
    if (searchCondition) conditions.push(searchCondition);
  }
  return conditions.length > 0 ? and(...conditions) : undefined;
}

/** Lists orders matching the filters, sorted and paged, with the total match count. Read-only. */
export async function listOrders(db: Database, query: OrderListQuery): Promise<OrderList> {
  if (!Number.isInteger(query.limit) || query.limit < 1) {
    throw new Error("limit must be a positive integer");
  }
  const offset = query.offset ?? 0;
  if (!Number.isInteger(offset) || offset < 0) {
    throw new Error("offset must be a non-negative integer");
  }

  const where = buildOrderFilters(query);
  const sortColumn = SORT_COLUMNS[query.sort ?? "createdTime"];
  const direction = query.direction ?? "desc";
  const orderBy =
    direction === "asc" ? sql`${sortColumn} asc nulls last` : sql`${sortColumn} desc nulls last`;

  const rows = await db
    .select({
      id: orders.id,
      amazonOrderId: orders.amazonOrderId,
      sellerOrderId: orders.sellerOrderId,
      marketplaceId: orders.marketplaceId,
      createdTime: orders.createdTime,
      lastUpdatedTime: orders.lastUpdatedTime,
      fulfillmentStatus: orders.fulfillmentStatus,
      fulfilledBy: orders.fulfilledBy,
      programs: orders.programs,
      lineItemCount: count(orderItems.id),
      unitsOrdered: sql<number | null>`cast(sum(${orderItems.quantityOrdered}) as integer)`,
      trackingNumbers: sql<
        string[]
      >`coalesce((select array_agg(distinct ${orderPackages.trackingNumber})
        from ${orderPackages} where ${orderPackages.orderId} = ${orders.id}
        and ${orderPackages.trackingNumber} is not null), '{}')`,
      grandTotalMinor: orders.grandTotalMinor,
      currency: orders.currency,
      returnState: returnStateSql,
      deliveryState: deliveryStateSql,
    })
    .from(orders)
    .leftJoin(orderItems, eq(orderItems.orderId, orders.id))
    .where(where)
    .groupBy(orders.id)
    .orderBy(orderBy, asc(orders.id))
    .limit(query.limit)
    .offset(offset);

  const [totalRow] = await db.select({ total: count() }).from(orders).where(where);

  return { rows, total: totalRow?.total ?? 0 };
}

/** Distinct marketplace IDs present in synced orders, for the marketplace filter. */
export async function listOrderMarketplaces(db: Database): Promise<string[]> {
  const rows = await db
    .selectDistinct({ marketplaceId: orders.marketplaceId })
    .from(orders)
    .where(isNotNull(orders.marketplaceId))
    .orderBy(asc(orders.marketplaceId));
  return rows.flatMap((row) => (row.marketplaceId ? [row.marketplaceId] : []));
}

/** Loads one order with its items, proceeds lines and packages, or null if it does not exist. */
export async function getOrderDetail(db: Database, orderId: string): Promise<OrderDetail | null> {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!order) {
    return null;
  }

  const [items, proceedsLines, packages] = await Promise.all([
    db
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId))
      .orderBy(asc(orderItems.amazonOrderItemId)),
    db
      .select()
      .from(orderProceedsLines)
      .where(eq(orderProceedsLines.orderId, orderId))
      .orderBy(
        // Order-level lines (no order item) first.
        sql`${orderProceedsLines.orderItemId} asc nulls first`,
        asc(orderProceedsLines.type),
        asc(orderProceedsLines.subtype),
      ),
    db
      .select()
      .from(orderPackages)
      .where(eq(orderPackages.orderId, orderId))
      .orderBy(asc(orderPackages.packageReferenceId)),
  ]);

  const [states] = await db
    .select({ returnState: returnStateSql, deliveryState: deliveryStateSql })
    .from(orders)
    .where(eq(orders.id, orderId));
  const returns = await db
    .select()
    .from(orderReturns)
    .where(
      and(
        eq(orderReturns.sellerAccountId, order.sellerAccountId),
        eq(orderReturns.amazonOrderId, order.amazonOrderId),
      ),
    )
    .orderBy(sql`${orderReturns.returnDate} asc nulls last`, asc(orderReturns.sku));

  const [raw] = await db
    .select({ payload: rawPayloads.payload, fetchedAt: rawPayloads.fetchedAt })
    .from(rawPayloads)
    .where(
      and(
        eq(rawPayloads.sellerAccountId, order.sellerAccountId),
        eq(rawPayloads.externalId, order.amazonOrderId),
      ),
    )
    .orderBy(desc(rawPayloads.fetchedAt))
    .limit(1);

  return {
    ...order,
    items,
    proceedsLines,
    packages,
    rawPayload: raw ?? null,
    returns,
    returnState: states?.returnState ?? null,
    deliveryState: states?.deliveryState ?? null,
  };
}

/** Orders sync status for every seller account; accounts that never synced have null fields. */
export async function listOrdersSyncStatus(db: Database): Promise<OrdersSyncStatus[]> {
  return db
    .select({
      sellerAccountId: sellerAccounts.id,
      sellerAccountName: sellerAccounts.name,
      lastSuccessAt: syncState.lastSuccessAt,
      lastError: syncState.lastError,
    })
    .from(sellerAccounts)
    .leftJoin(
      syncState,
      and(eq(syncState.sellerAccountId, sellerAccounts.id), eq(syncState.stream, "orders")),
    )
    .orderBy(asc(sellerAccounts.createdAt));
}
