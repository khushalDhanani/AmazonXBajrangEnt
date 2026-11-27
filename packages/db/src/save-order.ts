import type { Order, ProceedsBreakdown } from "@amazonxbaj/shared";
import { and, eq } from "drizzle-orm";
import type { Database } from "./db.js";
import { toMinorUnits } from "./money.js";
import { orderItems, orderPackages, orderProceedsLines, orders } from "./schema.js";

export interface SaveOrderResult {
  saved: boolean;
  orderId: string;
  skippedReason?: "older_update";
}

interface ProceedsLineRow {
  orderItemId: string | null;
  type: string;
  subtype: string | null;
  amountMinor: bigint;
  currency: string;
}

function parseTimestamp(value: string | undefined): Date | null {
  if (!value) return null;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    throw new Error(`Invalid timestamp: ${value}`);
  }
  return new Date(ms);
}

function resolveSellerOrderId(order: Order): string | null {
  const alias = order.orderAliases?.find((entry) => entry.aliasType === "SELLER_ORDER_ID");
  return alias?.aliasId ?? null;
}

function collectBreakdownLines(
  breakdowns: ProceedsBreakdown[] | undefined,
  orderItemId: string | null,
  parentType?: string,
): ProceedsLineRow[] {
  if (!breakdowns || breakdowns.length === 0) {
    return [];
  }

  const lines: ProceedsLineRow[] = [];

  for (const entry of breakdowns) {
    const resolvedType = parentType ?? entry.type;
    const resolvedSubtype = parentType
      ? (entry.subtype ?? entry.type ?? null)
      : (entry.subtype ?? null);

    if (entry.monetaryAmount && resolvedType) {
      const currency = entry.monetaryAmount.currencyCode;
      lines.push({
        orderItemId,
        type: resolvedType,
        subtype: resolvedSubtype,
        amountMinor: toMinorUnits(entry.monetaryAmount.amount, currency),
        currency,
      });
    }

    if (entry.breakdowns && entry.breakdowns.length > 0 && resolvedType) {
      lines.push(...collectBreakdownLines(entry.breakdowns, orderItemId, resolvedType));
    }
  }

  return lines;
}

/**
 * Idempotently persists an Order and its items, proceeds lines, and packages in one transaction.
 * Never overwrites a stored order that has a newer last_updated_time.
 */
export async function saveOrder(
  db: Database,
  sellerAccountId: string,
  order: Order,
): Promise<SaveOrderResult> {
  const createdTime = parseTimestamp(order.createdTime);
  const lastUpdatedTime = parseTimestamp(order.lastUpdatedTime);
  if (!createdTime || !lastUpdatedTime) {
    throw new Error(`Order ${order.orderId} is missing valid createdTime or lastUpdatedTime`);
  }

  return db.transaction(async (tx) => {
    const existing = await tx
      .select({
        id: orders.id,
        lastUpdatedTime: orders.lastUpdatedTime,
      })
      .from(orders)
      .where(
        and(eq(orders.sellerAccountId, sellerAccountId), eq(orders.amazonOrderId, order.orderId)),
      )
      .limit(1);

    const existingRow = existing[0];
    if (existingRow && existingRow.lastUpdatedTime.getTime() > lastUpdatedTime.getTime()) {
      return {
        saved: false,
        orderId: existingRow.id,
        skippedReason: "older_update",
      };
    }

    const grandTotal = order.proceeds?.grandTotal;
    const grandTotalMinor = grandTotal
      ? toMinorUnits(grandTotal.amount, grandTotal.currencyCode)
      : null;
    const orderCurrency = grandTotal?.currencyCode ?? null;
    const now = new Date();

    const [savedOrder] = await tx
      .insert(orders)
      .values({
        sellerAccountId,
        amazonOrderId: order.orderId,
        sellerOrderId: resolveSellerOrderId(order),
        marketplaceId: order.salesChannel.marketplaceId ?? null,
        createdTime,
        lastUpdatedTime,
        fulfillmentStatus: order.fulfillment?.fulfillmentStatus ?? null,
        fulfilledBy: order.fulfillment?.fulfilledBy ?? null,
        serviceLevel: order.fulfillment?.fulfillmentServiceLevel ?? null,
        shipByLatest: parseTimestamp(order.fulfillment?.shipByWindow?.latestDateTime),
        deliverByLatest: parseTimestamp(order.fulfillment?.deliverByWindow?.latestDateTime),
        programs: order.programs ?? null,
        grandTotalMinor,
        currency: orderCurrency,
      })
      .onConflictDoUpdate({
        target: [orders.sellerAccountId, orders.amazonOrderId],
        set: {
          sellerOrderId: resolveSellerOrderId(order),
          marketplaceId: order.salesChannel.marketplaceId ?? null,
          createdTime,
          lastUpdatedTime,
          fulfillmentStatus: order.fulfillment?.fulfillmentStatus ?? null,
          fulfilledBy: order.fulfillment?.fulfilledBy ?? null,
          serviceLevel: order.fulfillment?.fulfillmentServiceLevel ?? null,
          shipByLatest: parseTimestamp(order.fulfillment?.shipByWindow?.latestDateTime),
          deliverByLatest: parseTimestamp(order.fulfillment?.deliverByWindow?.latestDateTime),
          programs: order.programs ?? null,
          grandTotalMinor,
          currency: orderCurrency,
          updatedAt: now,
        },
      })
      .returning({ id: orders.id });

    if (!savedOrder) {
      throw new Error(`Failed to upsert order ${order.orderId}`);
    }

    const proceedsToUpsert: ProceedsLineRow[] = [
      ...collectBreakdownLines(order.proceeds?.breakdowns, null),
    ];

    for (const item of order.orderItems) {
      const unitPrice = item.product?.price?.unitPrice;
      const proceedsTotal = item.proceeds?.proceedsTotal;
      const itemCurrency = unitPrice?.currencyCode ?? proceedsTotal?.currencyCode ?? null;

      const [savedItem] = await tx
        .insert(orderItems)
        .values({
          sellerAccountId,
          orderId: savedOrder.id,
          amazonOrderItemId: item.orderItemId,
          asin: item.product?.asin ?? null,
          sku: item.product?.sellerSku ?? null,
          title: item.product?.title ?? null,
          quantityOrdered: item.quantityOrdered ?? null,
          quantityFulfilled: item.fulfillment?.quantityFulfilled ?? null,
          quantityUnfulfilled: item.fulfillment?.quantityUnfulfilled ?? null,
          unitPriceMinor: unitPrice ? toMinorUnits(unitPrice.amount, unitPrice.currencyCode) : null,
          proceedsTotalMinor: proceedsTotal
            ? toMinorUnits(proceedsTotal.amount, proceedsTotal.currencyCode)
            : null,
          currency: itemCurrency,
          programs: item.programs ?? null,
        })
        .onConflictDoUpdate({
          target: [orderItems.orderId, orderItems.amazonOrderItemId],
          set: {
            asin: item.product?.asin ?? null,
            sku: item.product?.sellerSku ?? null,
            title: item.product?.title ?? null,
            quantityOrdered: item.quantityOrdered ?? null,
            quantityFulfilled: item.fulfillment?.quantityFulfilled ?? null,
            quantityUnfulfilled: item.fulfillment?.quantityUnfulfilled ?? null,
            unitPriceMinor: unitPrice
              ? toMinorUnits(unitPrice.amount, unitPrice.currencyCode)
              : null,
            proceedsTotalMinor: proceedsTotal
              ? toMinorUnits(proceedsTotal.amount, proceedsTotal.currencyCode)
              : null,
            currency: itemCurrency,
            programs: item.programs ?? null,
            updatedAt: now,
          },
        })
        .returning({ id: orderItems.id });

      if (!savedItem) {
        throw new Error(`Failed to upsert order item ${item.orderItemId}`);
      }

      proceedsToUpsert.push(...collectBreakdownLines(item.proceeds?.breakdowns, savedItem.id));
    }

    for (const line of proceedsToUpsert) {
      await tx
        .insert(orderProceedsLines)
        .values({
          sellerAccountId,
          orderId: savedOrder.id,
          orderItemId: line.orderItemId,
          type: line.type,
          subtype: line.subtype,
          amountMinor: line.amountMinor,
          currency: line.currency,
        })
        .onConflictDoUpdate({
          target: [
            orderProceedsLines.orderId,
            orderProceedsLines.orderItemId,
            orderProceedsLines.type,
            orderProceedsLines.subtype,
          ],
          set: {
            amountMinor: line.amountMinor,
            currency: line.currency,
            updatedAt: now,
          },
        });
    }

    for (const pkg of order.packages ?? []) {
      await tx
        .insert(orderPackages)
        .values({
          sellerAccountId,
          orderId: savedOrder.id,
          packageReferenceId: pkg.packageReferenceId,
          carrier: pkg.carrier ?? null,
          trackingNumber: pkg.trackingNumber ?? null,
          shippingService: pkg.shippingService ?? null,
          status: pkg.packageStatus?.status ?? null,
          detailedStatus: pkg.packageStatus?.detailedStatus ?? null,
          packageCreatedTime: parseTimestamp(pkg.createdTime),
          shipTime: parseTimestamp(pkg.shipTime),
        })
        .onConflictDoUpdate({
          target: [orderPackages.orderId, orderPackages.packageReferenceId],
          set: {
            carrier: pkg.carrier ?? null,
            trackingNumber: pkg.trackingNumber ?? null,
            shippingService: pkg.shippingService ?? null,
            status: pkg.packageStatus?.status ?? null,
            detailedStatus: pkg.packageStatus?.detailedStatus ?? null,
            packageCreatedTime: parseTimestamp(pkg.createdTime),
            shipTime: parseTimestamp(pkg.shipTime),
            updatedAt: now,
          },
        });
    }

    return {
      saved: true,
      orderId: savedOrder.id,
    };
  });
}
