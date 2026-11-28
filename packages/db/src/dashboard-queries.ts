import { and, asc, count, eq, inArray, isNotNull, lte, sql } from "drizzle-orm";
import type { Database } from "./db.ts";
import { getPendingFinancesCount } from "./finance-summary.ts";
import { displayStatusSql } from "./order-queries.ts";
import { orderItems, orders } from "./schema.ts";

export const TO_SHIP_FULFILLMENT_STATUSES = ["UNSHIPPED", "PARTIALLY_SHIPPED"] as const;
export const IN_TRANSIT_PACKAGE_STATUSES = ["IN_TRANSIT", "SHIPPED"] as const;
export const LATE_RISK_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface DashboardToShipOrder {
  id: string;
  amazonOrderId: string;
  createdTime: Date;
  fulfillmentStatus: string | null;
  fulfilledBy: string | null;
  shipByLatest: Date | null;
  unitsOrdered: number | null;
}

export interface DashboardSummary {
  toShipCount: number;
  lateRiskCount: number;
  inTransitCount: number;
  feesPendingCount: number;
  toShipOrders: DashboardToShipOrder[];
}

/**
 * Computes the Dashboard's 4 top-level metrics and the urgent unshipped orders list:
 * - toShipCount: orders with fulfillmentStatus IN ('UNSHIPPED', 'PARTIALLY_SHIPPED')
 * - lateRiskCount: to-ship orders with shipByLatest <= now + 24 hours (overdue or due within 24h)
 * - inTransitCount: orders whose derived display status is not RETURNED and have a package in ('IN_TRANSIT', 'SHIPPED')
 * - feesPendingCount: non-cancelled orders with zero rows in fin_transactions
 */
export async function getDashboardSummary(
  db: Database,
  now: Date = new Date(),
  toShipLimit = 10,
  sellerAccountId?: string,
): Promise<DashboardSummary> {
  if (Number.isNaN(now.getTime())) {
    throw new Error("now must be a valid Date");
  }
  if (!Number.isInteger(toShipLimit) || toShipLimit < 1) {
    throw new Error("toShipLimit must be a positive integer");
  }

  const lateRiskCutoff = new Date(now.getTime() + LATE_RISK_WINDOW_MS);
  const accountCondition = sellerAccountId
    ? eq(orders.sellerAccountId, sellerAccountId)
    : undefined;
  const toShipBase = inArray(orders.fulfillmentStatus, [...TO_SHIP_FULFILLMENT_STATUSES]);
  const toShipCondition = accountCondition ? and(accountCondition, toShipBase) : toShipBase;
  const inTransitSql = sql`(${displayStatusSql}) IS DISTINCT FROM 'RETURNED'
    AND EXISTS (
      SELECT 1 FROM "order_packages"
      WHERE "order_packages"."order_id" = "orders"."id"
        AND "order_packages"."status" IN ('IN_TRANSIT', 'SHIPPED')
    )`;
  const inTransitCondition = accountCondition ? and(accountCondition, inTransitSql) : inTransitSql;

  const [[toShipRow], [lateRiskRow], [inTransitRow], feesPendingCount, toShipOrders] =
    await Promise.all([
      db.select({ total: count() }).from(orders).where(toShipCondition),
      db
        .select({ total: count() })
        .from(orders)
        .where(
          and(
            toShipCondition,
            isNotNull(orders.shipByLatest),
            lte(orders.shipByLatest, lateRiskCutoff),
          ),
        ),
      db.select({ total: count() }).from(orders).where(inTransitCondition),
      getPendingFinancesCount(db, sellerAccountId),
      db
        .select({
          id: orders.id,
          amazonOrderId: orders.amazonOrderId,
          createdTime: orders.createdTime,
          fulfillmentStatus: orders.fulfillmentStatus,
          fulfilledBy: orders.fulfilledBy,
          shipByLatest: orders.shipByLatest,
          unitsOrdered: sql<number | null>`cast(sum(${orderItems.quantityOrdered}) as integer)`,
        })
        .from(orders)
        .leftJoin(orderItems, sql`${orderItems.orderId} = ${orders.id}`)
        .where(toShipCondition)
        .groupBy(orders.id)
        .orderBy(
          sql`${orders.shipByLatest} asc nulls last`,
          asc(orders.createdTime),
          asc(orders.id),
        )
        .limit(toShipLimit),
    ]);

  return {
    toShipCount: toShipRow?.total ?? 0,
    lateRiskCount: lateRiskRow?.total ?? 0,
    inTransitCount: inTransitRow?.total ?? 0,
    feesPendingCount,
    toShipOrders,
  };
}
