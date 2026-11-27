import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import type { Database } from "./db.ts";
import {
  orderItems,
  orderPackages,
  orderProceedsLines,
  orders,
  sellerAccounts,
  syncState,
} from "./schema.ts";

export interface OrderListRow {
  id: string;
  amazonOrderId: string;
  sellerOrderId: string | null;
  createdTime: Date;
  lastUpdatedTime: Date;
  fulfillmentStatus: string | null;
  fulfilledBy: string | null;
  lineItemCount: number;
  grandTotalMinor: bigint | null;
  currency: string | null;
}

export interface OrderList {
  rows: OrderListRow[];
  total: number;
}

export type OrderDetail = typeof orders.$inferSelect & {
  items: (typeof orderItems.$inferSelect)[];
  proceedsLines: (typeof orderProceedsLines.$inferSelect)[];
  packages: (typeof orderPackages.$inferSelect)[];
};

export interface OrdersSyncStatus {
  sellerAccountId: string;
  sellerAccountName: string;
  lastSuccessAt: Date | null;
  lastError: string | null;
}

/** Lists the most recently created orders with their line-item counts. Read-only. */
export async function listOrders(db: Database, options: { limit: number }): Promise<OrderList> {
  if (!Number.isInteger(options.limit) || options.limit < 1) {
    throw new Error("limit must be a positive integer");
  }

  const rows = await db
    .select({
      id: orders.id,
      amazonOrderId: orders.amazonOrderId,
      sellerOrderId: orders.sellerOrderId,
      createdTime: orders.createdTime,
      lastUpdatedTime: orders.lastUpdatedTime,
      fulfillmentStatus: orders.fulfillmentStatus,
      fulfilledBy: orders.fulfilledBy,
      lineItemCount: count(orderItems.id),
      grandTotalMinor: orders.grandTotalMinor,
      currency: orders.currency,
    })
    .from(orders)
    .leftJoin(orderItems, eq(orderItems.orderId, orders.id))
    .groupBy(orders.id)
    .orderBy(desc(orders.createdTime), asc(orders.id))
    .limit(options.limit);

  const [totalRow] = await db.select({ total: count() }).from(orders);

  return { rows, total: totalRow?.total ?? 0 };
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

  return { ...order, items, proceedsLines, packages };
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
