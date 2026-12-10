import { ORDERS_RAW_PAYLOAD_SOURCE } from "@amazonxbaj/shared";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from "drizzle-orm";
import { LATE_RISK_WINDOW_MS, TO_SHIP_FULFILLMENT_STATUSES } from "./dashboard-queries.ts";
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

export interface OrderListItemPreview {
  title: string | null;
  sku: string | null;
  asin: string | null;
  quantityOrdered: number | null;
}

export interface OrderListPackagePreview {
  trackingNumber: string | null;
  carrier: string | null;
  status: string | null;
  detailedStatus: string | null;
  packageCreatedTime: string | null;
  shipTime: string | null;
}

export interface OrderListRow {
  id: string;
  amazonOrderId: string;
  sellerOrderId: string | null;
  marketplaceId: string | null;
  createdTime: Date;
  lastUpdatedTime: Date;
  shipByLatest: Date | null;
  deliverByLatest: Date | null;
  fulfillmentStatus: string | null;
  fulfilledBy: string | null;
  programs: string[] | null;
  lineItemCount: number;
  /** Sum of quantityOrdered over the order's items; null when no item reports a quantity. */
  unitsOrdered: number | null;
  itemsPreview: OrderListItemPreview[];
  trackingNumbers: string[];
  packagesPreview: OrderListPackagePreview[];
  grandTotalMinor: bigint | null;
  currency: string | null;
  /** The one status the UI shows and filters on; see DISPLAY_STATUS_RULES. */
  displayStatus: string | null;
}

/**
 * Derived statuses that can replace Amazon's stored status in the UI. Amazon's own
 * `fulfillment_status` is never changed. Precedence:
 * 1. RETURNED: counted returned units reach the known ordered quantity of every item.
 * 2. PARTIALLY_RETURNED: any other order with counted returns (including unknown quantities).
 * 3. DELIVERED: MERCHANT order whose every package has Amazon status DELIVERED.
 * 4. Otherwise Amazon's status as stored (FBA orders without returns stay "SHIPPED").
 * Returns are matched on order ID plus SKU, or ASIN when SKUs differ. ReturnlessRefund rows are
 * stored but never counted: the customer kept the item.
 */
export const DERIVED_DISPLAY_STATUSES = ["RETURNED", "PARTIALLY_RETURNED", "DELIVERED"] as const;
export type DerivedDisplayStatus = (typeof DERIVED_DISPLAY_STATUSES)[number];

export interface OrderList {
  rows: OrderListRow[];
  total: number;
  nextCursor: string | null;
  prevCursor: string | null;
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

export const ORDER_ATTENTION_FILTERS = ["needs_attention"] as const;
export type OrderAttentionFilter = (typeof ORDER_ATTENTION_FILTERS)[number];

export interface OrderSummaryCounts {
  all: number;
  unshipped: number;
  shipped: number;
  cancelled: number;
  needsAttention: number;
}

export interface OrderListQuery {
  /** Required so a query can never return another seller account's orders. */
  sellerAccountId: string;
  /** Inclusive lower bound on createdTime. */
  createdFrom?: Date;
  /** Exclusive upper bound on createdTime. */
  createdBefore?: Date;
  marketplaceId?: string;
  /** Matches the persisted displayed status: Amazon's status or a DERIVED_DISPLAY_STATUSES value. */
  status?: string;
  /** Composite operational attention filter. */
  attention?: OrderAttentionFilter;
  /** Reference timestamp for deadline-based attention checks (defaults to current time). */
  now?: Date;
  fulfilledBy?: string;
  /** Matches orders whose `programs` array contains this program value. */
  program?: string;
  /** Case-insensitive substring of order ID, seller order ID, item SKU/ASIN/title, or tracking number. */
  search?: string;
  sort?: OrderSortField;
  direction?: SortDirection;
  limit: number;
  offset?: number;
  /** Opaque keyset cursor returned by a previous page (`nextCursor`). Takes precedence over `offset`. */
  after?: string;
  /** Opaque keyset cursor for paging backwards (`prevCursor`). */
  before?: string;
}

export type OrderDetail = typeof orders.$inferSelect & {
  items: (typeof orderItems.$inferSelect)[];
  proceedsLines: (typeof orderProceedsLines.$inferSelect)[];
  packages: (typeof orderPackages.$inferSelect)[];
  /** The most recently saved SP-API payload for this order (buyer data already removed). */
  /** When the stored raw payload was fetched; the JSON itself loads via `getOrderRawPayload`. */
  rawPayloadFetchedAt: Date | null;
  returns: (typeof orderReturns.$inferSelect)[];
  displayStatus: string | null;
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

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class InvalidOrderCursorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidOrderCursorError";
  }
}

interface EncodedOrderCursor {
  s: OrderSortField;
  d: SortDirection;
  v: string | null;
  id: string;
}

function serializeCursorValue(sort: OrderSortField, row: OrderListRow): string | null {
  switch (sort) {
    case "createdTime":
      return row.createdTime.toISOString();
    case "lastUpdatedTime":
      return row.lastUpdatedTime.toISOString();
    case "amazonOrderId":
      return row.amazonOrderId;
    case "fulfillmentStatus":
      return row.fulfillmentStatus;
    case "grandTotal":
      return row.grandTotalMinor === null ? null : row.grandTotalMinor.toString();
  }
}

function encodeOrderCursor(
  sort: OrderSortField,
  direction: SortDirection,
  row: OrderListRow,
): string {
  const payload: EncodedOrderCursor = {
    s: sort,
    d: direction,
    v: serializeCursorValue(sort, row),
    id: row.id,
  };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function parseCursorValue(
  sort: OrderSortField,
  rawValue: string | null,
): Date | string | bigint | null {
  if (rawValue === null) {
    if (sort === "createdTime" || sort === "lastUpdatedTime" || sort === "amazonOrderId") {
      throw new InvalidOrderCursorError("Invalid cursor: unexpected null sort value");
    }
    return null;
  }
  switch (sort) {
    case "createdTime":
    case "lastUpdatedTime": {
      const date = new Date(rawValue);
      if (Number.isNaN(date.getTime())) {
        throw new InvalidOrderCursorError("Invalid cursor timestamp");
      }
      return date;
    }
    case "amazonOrderId":
    case "fulfillmentStatus":
      return rawValue;
    case "grandTotal":
      if (!/^-?\d+$/.test(rawValue)) {
        throw new InvalidOrderCursorError("Invalid cursor amount");
      }
      return BigInt(rawValue);
  }
}

function decodeOrderCursor(
  token: string,
  expectedSort: OrderSortField,
  expectedDirection: SortDirection,
): { value: Date | string | bigint | null; id: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
  } catch {
    throw new InvalidOrderCursorError("Malformed order list cursor");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new InvalidOrderCursorError("Malformed order list cursor");
  }
  const record = parsed as Record<string, unknown>;
  if (record.s !== expectedSort || record.d !== expectedDirection) {
    throw new InvalidOrderCursorError("Order list cursor does not match current sort");
  }
  if (typeof record.id !== "string" || !UUID_PATTERN.test(record.id)) {
    throw new InvalidOrderCursorError("Invalid order list cursor id");
  }
  if (record.v !== null && typeof record.v !== "string") {
    throw new InvalidOrderCursorError("Invalid order list cursor value");
  }
  return {
    value: parseCursorValue(expectedSort, record.v),
    id: record.id,
  };
}

function buildKeysetCondition(
  sort: OrderSortField,
  direction: SortDirection,
  token: string,
  edge: "after" | "before",
): SQL {
  const sortColumn = SORT_COLUMNS[sort];
  const { value, id } = decodeOrderCursor(token, sort, direction);

  if (value === null) {
    if (edge === "after") {
      return and(isNull(sortColumn), gt(orders.id, id)) ?? sql`false`;
    }
    return or(isNotNull(sortColumn), and(isNull(sortColumn), lt(orders.id, id))) ?? sql`false`;
  }

  if (edge === "after") {
    const compare = direction === "asc" ? gt(sortColumn, value) : lt(sortColumn, value);
    return (
      or(compare, and(eq(sortColumn, value), gt(orders.id, id)), isNull(sortColumn)) ?? sql`false`
    );
  }

  const compare = direction === "asc" ? lt(sortColumn, value) : gt(sortColumn, value);
  return or(compare, and(eq(sortColumn, value), lt(orders.id, id))) ?? sql`false`;
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/**
 * Real operational conditions requiring seller attention:
 * 1. Returned, partially returned, or unfulfillable orders.
 * 2. Unshipped / partially shipped orders whose ship-by deadline is overdue or within 24 hours.
 * 3. Non-cancelled orders with package exceptions (UNDELIVERABLE, PICKUP_FAILED, DELIVERY_FAILED,
 *    DELAYED, RETURNED_TO_SELLER, RTO).
 * 4. Shipped / partially shipped MERCHANT orders with no tracking number.
 */
function buildNeedsAttentionCondition(now: Date): SQL {
  const lateRiskCutoff = new Date(now.getTime() + LATE_RISK_WINDOW_MS);
  return (
    or(
      inArray(orders.displayStatus, ["RETURNED", "PARTIALLY_RETURNED", "UNFULFILLABLE"]),
      and(
        inArray(orders.fulfillmentStatus, [...TO_SHIP_FULFILLMENT_STATUSES]),
        isNotNull(orders.shipByLatest),
        lte(orders.shipByLatest, lateRiskCutoff),
      ),
      sql`(${orders.fulfillmentStatus} IS DISTINCT FROM 'CANCELLED' AND EXISTS (
        SELECT 1 FROM ${orderPackages}
        WHERE ${orderPackages.orderId} = ${orders.id}
          AND (
            ${orderPackages.status} = 'UNDELIVERABLE'
            OR ${orderPackages.detailedStatus} ILIKE '%PICKUP_FAILED%'
            OR ${orderPackages.detailedStatus} ILIKE '%DELIVERY_FAILED%'
            OR ${orderPackages.detailedStatus} ILIKE '%DELAYED%'
            OR ${orderPackages.detailedStatus} ILIKE '%RETURNED_TO_SELLER%'
            OR ${orderPackages.detailedStatus} ILIKE '%RTO%'
          )
      ))`,
      sql`(${orders.fulfillmentStatus} IN ('SHIPPED', 'PARTIALLY_SHIPPED')
        AND ${orders.fulfilledBy} = 'MERCHANT'
        AND NOT EXISTS (
          SELECT 1 FROM ${orderPackages}
          WHERE ${orderPackages.orderId} = ${orders.id}
            AND ${orderPackages.trackingNumber} IS NOT NULL
        ))`,
    ) ?? sql`false`
  );
}

type OrderBaseFilterQuery = Pick<
  OrderListQuery,
  | "sellerAccountId"
  | "createdFrom"
  | "createdBefore"
  | "marketplaceId"
  | "fulfilledBy"
  | "program"
  | "search"
>;

function buildBaseOrderConditions(query: OrderBaseFilterQuery): SQL[] {
  const conditions: SQL[] = [];
  conditions.push(eq(orders.sellerAccountId, query.sellerAccountId));
  if (query.createdFrom) conditions.push(gte(orders.createdTime, query.createdFrom));
  if (query.createdBefore) conditions.push(lt(orders.createdTime, query.createdBefore));
  if (query.marketplaceId) conditions.push(eq(orders.marketplaceId, query.marketplaceId));
  if (query.fulfilledBy) conditions.push(eq(orders.fulfilledBy, query.fulfilledBy));
  if (query.program) conditions.push(sql`${query.program} = ANY(${orders.programs})`);

  const search = query.search?.trim();
  if (search) {
    const pattern = `%${escapeLikePattern(search)}%`;
    const searchCondition = or(
      ilike(orders.amazonOrderId, pattern),
      ilike(orders.sellerOrderId, pattern),
      sql`exists (select 1 from ${orderItems} where ${orderItems.orderId} = ${orders.id}
        and (${orderItems.sku} ilike ${pattern}
          or ${orderItems.asin} ilike ${pattern}
          or ${orderItems.title} ilike ${pattern}))`,
      sql`exists (select 1 from ${orderPackages} where ${orderPackages.orderId} = ${orders.id}
        and ${orderPackages.trackingNumber} ilike ${pattern})`,
    );
    if (searchCondition) conditions.push(searchCondition);
  }
  return conditions;
}

function buildOrderFilters(query: OrderListQuery): SQL | undefined {
  const conditions = buildBaseOrderConditions(query);
  if (query.status) {
    conditions.push(eq(orders.displayStatus, query.status));
  }
  if (query.attention === "needs_attention") {
    conditions.push(buildNeedsAttentionCondition(query.now ?? new Date()));
  }
  return and(...conditions);
}

/**
 * Computes operational summary counts across the complete matching dataset (never limited to the
 * current page), ignoring `status` and `attention` so all summary cards stay comparable.
 */
export async function getOrderSummaryCounts(
  db: Database,
  query: OrderBaseFilterQuery,
  now: Date = new Date(),
): Promise<OrderSummaryCounts> {
  const baseWhere = and(...buildBaseOrderConditions(query));
  const needsAttentionSql = buildNeedsAttentionCondition(now);
  const [row] = await db
    .select({
      all: sql<number>`cast(count(*) as integer)`,
      unshipped: sql<number>`cast(count(*) filter (where ${orders.displayStatus} = 'UNSHIPPED') as integer)`,
      shipped: sql<number>`cast(count(*) filter (where ${orders.displayStatus} = 'SHIPPED') as integer)`,
      cancelled: sql<number>`cast(count(*) filter (where ${orders.displayStatus} = 'CANCELLED') as integer)`,
      needsAttention: sql<number>`cast(count(*) filter (where ${needsAttentionSql}) as integer)`,
    })
    .from(orders)
    .where(baseWhere);
  return {
    all: row?.all ?? 0,
    unshipped: row?.unshipped ?? 0,
    shipped: row?.shipped ?? 0,
    cancelled: row?.cancelled ?? 0,
    needsAttention: row?.needsAttention ?? 0,
  };
}

/**
 * Lists orders matching the filters, sorted and paged (by keyset `after`/`before` cursor or
 * `offset`), with the total match count. Read-only.
 */
export async function listOrders(db: Database, query: OrderListQuery): Promise<OrderList> {
  if (!Number.isInteger(query.limit) || query.limit < 1) {
    throw new Error("limit must be a positive integer");
  }
  if (query.after && query.before) {
    throw new InvalidOrderCursorError("Pass either after or before cursor, not both");
  }
  const offset = query.offset ?? 0;
  if (!Number.isInteger(offset) || offset < 0) {
    throw new Error("offset must be a non-negative integer");
  }

  const baseWhere = buildOrderFilters(query);
  const sort = query.sort ?? "createdTime";
  const sortColumn = SORT_COLUMNS[sort];
  const direction = query.direction ?? "desc";

  const isBefore = Boolean(query.before);
  const cursorCondition = query.after
    ? buildKeysetCondition(sort, direction, query.after, "after")
    : query.before
      ? buildKeysetCondition(sort, direction, query.before, "before")
      : undefined;

  const rowsWhere =
    baseWhere && cursorCondition ? and(baseWhere, cursorCondition) : (cursorCondition ?? baseWhere);

  const primaryOrder = isBefore
    ? direction === "asc"
      ? sql`${sortColumn} desc nulls first`
      : sql`${sortColumn} asc nulls first`
    : direction === "asc"
      ? sql`${sortColumn} asc nulls last`
      : sql`${sortColumn} desc nulls last`;
  const tieOrder = isBefore ? desc(orders.id) : asc(orders.id);

  const selectQuery = db
    .select({
      id: orders.id,
      amazonOrderId: orders.amazonOrderId,
      sellerOrderId: orders.sellerOrderId,
      marketplaceId: orders.marketplaceId,
      createdTime: orders.createdTime,
      lastUpdatedTime: orders.lastUpdatedTime,
      shipByLatest: orders.shipByLatest,
      deliverByLatest: orders.deliverByLatest,
      fulfillmentStatus: orders.fulfillmentStatus,
      fulfilledBy: orders.fulfilledBy,
      programs: orders.programs,
      lineItemCount: count(orderItems.id),
      unitsOrdered: sql<number | null>`cast(sum(${orderItems.quantityOrdered}) as integer)`,
      itemsPreview: sql<
        OrderListItemPreview[]
      >`coalesce(json_agg(json_build_object('title', ${orderItems.title}, 'sku', ${orderItems.sku}, 'asin', ${orderItems.asin}, 'quantityOrdered', ${orderItems.quantityOrdered}) order by ${orderItems.amazonOrderItemId}) filter (where ${orderItems.id} is not null), '[]'::json)`,
      trackingNumbers: sql<
        string[]
      >`coalesce((select array_agg(distinct ${orderPackages.trackingNumber})
        from ${orderPackages} where ${orderPackages.orderId} = ${orders.id}
        and ${orderPackages.trackingNumber} is not null), '{}')`,
      packagesPreview: sql<OrderListPackagePreview[]>`coalesce((select json_agg(json_build_object(
          'trackingNumber', ${orderPackages.trackingNumber},
          'carrier', ${orderPackages.carrier},
          'status', ${orderPackages.status},
          'detailedStatus', ${orderPackages.detailedStatus},
          'packageCreatedTime', ${orderPackages.packageCreatedTime},
          'shipTime', ${orderPackages.shipTime}
        ) order by ${orderPackages.packageReferenceId})
        from ${orderPackages} where ${orderPackages.orderId} = ${orders.id}), '[]'::json)`,
      grandTotalMinor: orders.grandTotalMinor,
      currency: orders.currency,
      displayStatus: orders.displayStatus,
    })
    .from(orders)
    .leftJoin(orderItems, eq(orderItems.orderId, orders.id))
    .where(rowsWhere)
    .groupBy(orders.id)
    .orderBy(primaryOrder, tieOrder)
    .limit(query.limit + 1);

  const pagedRows =
    !query.after && !query.before && offset > 0 ? selectQuery.offset(offset) : selectQuery;

  const [fetchedRows, [totalRow]] = await Promise.all([
    pagedRows,
    db.select({ total: count() }).from(orders).where(baseWhere),
  ]);

  const hasMore = fetchedRows.length > query.limit;
  const sliced = hasMore ? fetchedRows.slice(0, query.limit) : fetchedRows;
  const rows = isBefore ? sliced.reverse() : sliced;

  const firstRow = rows[0];
  const lastRow = rows[rows.length - 1];
  const nextCursor =
    lastRow && ((isBefore && rows.length > 0) || (!isBefore && hasMore))
      ? encodeOrderCursor(sort, direction, lastRow)
      : null;
  const prevCursor =
    firstRow && ((isBefore && hasMore) || (!isBefore && (Boolean(query.after) || offset > 0)))
      ? encodeOrderCursor(sort, direction, firstRow)
      : null;

  return {
    rows,
    total: totalRow?.total ?? 0,
    nextCursor,
    prevCursor,
  };
}

/** Distinct marketplace IDs present in synced orders, for the marketplace filter. */
export async function listOrderMarketplaces(
  db: Database,
  sellerAccountId: string,
): Promise<string[]> {
  const where = and(eq(orders.sellerAccountId, sellerAccountId), isNotNull(orders.marketplaceId));
  const rows = await db
    .selectDistinct({ marketplaceId: orders.marketplaceId })
    .from(orders)
    .where(where)
    .orderBy(asc(orders.marketplaceId));
  return rows.flatMap((row) => (row.marketplaceId ? [row.marketplaceId] : []));
}

/** Distinct fulfillment channels present in synced orders, for the channel filter. */
export async function listOrderChannels(db: Database, sellerAccountId: string): Promise<string[]> {
  const where = and(eq(orders.sellerAccountId, sellerAccountId), isNotNull(orders.fulfilledBy));
  const rows = await db
    .selectDistinct({ fulfilledBy: orders.fulfilledBy })
    .from(orders)
    .where(where)
    .orderBy(asc(orders.fulfilledBy));
  return rows.flatMap((row) => (row.fulfilledBy ? [row.fulfilledBy] : []));
}

/** Distinct program tags present in synced orders, for the programs filter. */
export async function listOrderPrograms(db: Database, sellerAccountId: string): Promise<string[]> {
  const result = await db.execute<{ program: string }>(sql`
    SELECT DISTINCT unnest(${orders.programs}) AS program
    FROM ${orders}
    WHERE ${orders.sellerAccountId} = ${sellerAccountId}
      AND ${orders.programs} IS NOT NULL
    ORDER BY program ASC
  `);
  return result.rows.map((row) => row.program).filter((program) => program.length > 0);
}

/** Matches an order's stored Orders API payloads (never a Finances or report payload). */
function orderRawPayloadWhere(sellerAccountId: string, amazonOrderId: string) {
  return and(
    eq(rawPayloads.sellerAccountId, sellerAccountId),
    eq(rawPayloads.source, ORDERS_RAW_PAYLOAD_SOURCE),
    eq(rawPayloads.externalId, amazonOrderId),
  );
}

/** Newest payload first. */
const RAW_PAYLOAD_NEWEST_FIRST = [
  desc(rawPayloads.fetchedAt),
  desc(rawPayloads.updatedAt),
  desc(rawPayloads.id),
] as const;

/**
 * The newest PII-redacted Orders API payload for an order of the seller account, or null when the
 * order does not exist there or has no stored payload.
 */
export async function getOrderRawPayload(
  db: Database,
  orderId: string,
  sellerAccountId: string,
): Promise<{ payload: unknown; fetchedAt: Date } | null> {
  const [order] = await db
    .select({ amazonOrderId: orders.amazonOrderId })
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.sellerAccountId, sellerAccountId)))
    .limit(1);
  if (!order) return null;
  const [raw] = await db
    .select({ payload: rawPayloads.payload, fetchedAt: rawPayloads.fetchedAt })
    .from(rawPayloads)
    .where(orderRawPayloadWhere(sellerAccountId, order.amazonOrderId))
    .orderBy(...RAW_PAYLOAD_NEWEST_FIRST)
    .limit(1);
  return raw ?? null;
}

/**
 * Loads one order with its items, proceeds lines and packages, or null if it does not exist
 * or belongs to a different seller account.
 */
export async function getOrderDetailByAmazonOrderId(
  db: Database,
  amazonOrderId: string,
  sellerAccountId: string,
): Promise<OrderDetail | null> {
  const [row] = await db
    .select({ id: orders.id })
    .from(orders)
    .where(
      and(eq(orders.amazonOrderId, amazonOrderId), eq(orders.sellerAccountId, sellerAccountId)),
    )
    .limit(1);
  if (!row) {
    return null;
  }
  return getOrderDetail(db, row.id, sellerAccountId);
}

export async function getOrderDetail(
  db: Database,
  orderId: string,
  sellerAccountId: string,
): Promise<OrderDetail | null> {
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.sellerAccountId, sellerAccountId)))
    .limit(1);
  if (!order) {
    return null;
  }

  const [items, proceedsLines, packages, returns, [raw]] = await Promise.all([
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
    db
      .select()
      .from(orderReturns)
      .where(
        and(
          eq(orderReturns.sellerAccountId, order.sellerAccountId),
          eq(orderReturns.amazonOrderId, order.amazonOrderId),
        ),
      )
      .orderBy(sql`${orderReturns.returnDate} asc nulls last`, asc(orderReturns.sku)),
    db
      .select({ fetchedAt: rawPayloads.fetchedAt })
      .from(rawPayloads)
      .where(orderRawPayloadWhere(order.sellerAccountId, order.amazonOrderId))
      .orderBy(...RAW_PAYLOAD_NEWEST_FIRST)
      .limit(1),
  ]);

  return {
    ...order,
    items,
    proceedsLines,
    packages,
    rawPayloadFetchedAt: raw?.fetchedAt ?? null,
    returns,
  };
}

/** Orders sync status for seller accounts; accounts that never synced have null fields. */
export async function listOrdersSyncStatus(
  db: Database,
  sellerAccountId?: string,
): Promise<OrdersSyncStatus[]> {
  const baseQuery = db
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
    );
  const filtered = sellerAccountId
    ? baseQuery.where(eq(sellerAccounts.id, sellerAccountId))
    : baseQuery;
  return filtered.orderBy(asc(sellerAccounts.createdAt));
}
