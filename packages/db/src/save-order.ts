import type { Order, ProceedsBreakdown } from "@amazonxbaj/shared";
import { and, eq, notInArray } from "drizzle-orm";
import type { Database } from "./db.ts";
import { refreshOrderDisplayStatus } from "./display-status.ts";
import { toMinorUnits } from "./money.ts";
import { orderItems, orderPackages, orderProceedsLines, orders } from "./schema.ts";

export interface SaveOrderResult {
  saved: boolean;
  created: boolean;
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

function parseTimestamp(value: unknown): Date | null {
  if (value === undefined) return null;
  if (typeof value !== "string") {
    throw new Error("Invalid timestamp: expected string");
  }
  if (value.length === 0) return null;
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertOptionalString(value: unknown, context: string): void {
  if (value !== undefined && typeof value !== "string") {
    throw new Error(`${context} (expected string)`);
  }
}

function assertOptionalFiniteNumber(value: unknown, context: string): void {
  if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value))) {
    throw new Error(`${context} (expected finite number)`);
  }
}

function assertOptionalStringArray(value: unknown, context: string): void {
  if (value === undefined) return;
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
    throw new Error(`${context} (expected string array)`);
  }
}

function assertMoney(value: unknown, context: string): void {
  if (!isRecord(value)) {
    throw new Error(`${context} (expected money object)`);
  }
  if (typeof value.amount !== "string" && typeof value.amount !== "number") {
    throw new Error(`${context} is missing valid amount`);
  }
  if (typeof value.currencyCode !== "string" || value.currencyCode.trim() === "") {
    throw new Error(`${context} is missing valid currencyCode`);
  }
}

function assertBreakdowns(value: unknown, context: string): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    throw new Error(`${context} (expected array)`);
  }
  for (const entry of value) {
    if (!isRecord(entry)) {
      throw new Error(`${context} contains a non-object breakdown entry`);
    }
    assertOptionalString(entry.type, `${context} has invalid type`);
    assertOptionalString(entry.subtype, `${context} has invalid subtype`);
    if (entry.monetaryAmount !== undefined) {
      assertMoney(entry.monetaryAmount, `${context} has invalid monetaryAmount`);
    }
    assertBreakdowns(entry.breakdowns, `${context} nested breakdowns`);
  }
}

function assertOrderBoundary(order: unknown): asserts order is Order {
  if (!isRecord(order)) {
    throw new Error("Invalid order payload: expected an object");
  }
  if (typeof order.orderId !== "string" || order.orderId.trim() === "") {
    throw new Error("Invalid order payload: missing non-empty orderId");
  }
  const orderId = order.orderId;
  if (!isRecord(order.salesChannel)) {
    throw new Error(`Order ${orderId} is missing valid salesChannel`);
  }
  assertOptionalString(
    order.salesChannel.marketplaceId,
    `Order ${orderId} has invalid salesChannel.marketplaceId`,
  );

  if (order.orderAliases !== undefined) {
    if (!Array.isArray(order.orderAliases)) {
      throw new Error(`Order ${orderId} has invalid orderAliases (expected array)`);
    }
    for (const alias of order.orderAliases) {
      if (!isRecord(alias)) {
        throw new Error(`Order ${orderId} has a non-object entry in orderAliases`);
      }
      assertOptionalString(alias.aliasType, `Order ${orderId} has invalid orderAliases.aliasType`);
      assertOptionalString(alias.aliasId, `Order ${orderId} has invalid orderAliases.aliasId`);
    }
  }

  if (order.fulfillment !== undefined) {
    if (!isRecord(order.fulfillment)) {
      throw new Error(`Order ${orderId} has invalid fulfillment (expected object)`);
    }
    assertOptionalString(
      order.fulfillment.fulfillmentStatus,
      `Order ${orderId} has invalid fulfillment.fulfillmentStatus`,
    );
    assertOptionalString(
      order.fulfillment.fulfilledBy,
      `Order ${orderId} has invalid fulfillment.fulfilledBy`,
    );
    assertOptionalString(
      order.fulfillment.fulfillmentServiceLevel,
      `Order ${orderId} has invalid fulfillment.fulfillmentServiceLevel`,
    );
    if (order.fulfillment.shipByWindow !== undefined) {
      if (!isRecord(order.fulfillment.shipByWindow)) {
        throw new Error(`Order ${orderId} has invalid fulfillment.shipByWindow`);
      }
      parseTimestamp(order.fulfillment.shipByWindow.latestDateTime);
    }
    if (order.fulfillment.deliverByWindow !== undefined) {
      if (!isRecord(order.fulfillment.deliverByWindow)) {
        throw new Error(`Order ${orderId} has invalid fulfillment.deliverByWindow`);
      }
      parseTimestamp(order.fulfillment.deliverByWindow.latestDateTime);
    }
  }

  assertOptionalStringArray(order.programs, `Order ${orderId} has invalid programs`);

  if (order.proceeds !== undefined) {
    if (!isRecord(order.proceeds)) {
      throw new Error(`Order ${orderId} has invalid proceeds (expected object)`);
    }
    if (order.proceeds.grandTotal !== undefined) {
      assertMoney(order.proceeds.grandTotal, `Order ${orderId} proceeds.grandTotal`);
    }
    assertBreakdowns(order.proceeds.breakdowns, `Order ${orderId} proceeds.breakdowns`);
  }

  if (!Array.isArray(order.orderItems)) {
    throw new Error(`Order ${orderId} is missing valid orderItems array`);
  }
  for (const item of order.orderItems) {
    if (!isRecord(item) || typeof item.orderItemId !== "string" || item.orderItemId.trim() === "") {
      throw new Error(`Order ${orderId} has an item missing valid orderItemId`);
    }
    assertOptionalFiniteNumber(
      item.quantityOrdered,
      `Order ${orderId} item ${item.orderItemId} has invalid quantityOrdered`,
    );
    if (item.product !== undefined) {
      if (!isRecord(item.product)) {
        throw new Error(`Order ${orderId} item ${item.orderItemId} has invalid product`);
      }
      assertOptionalString(
        item.product.asin,
        `Order ${orderId} item ${item.orderItemId} has invalid product.asin`,
      );
      assertOptionalString(
        item.product.sellerSku,
        `Order ${orderId} item ${item.orderItemId} has invalid product.sellerSku`,
      );
      assertOptionalString(
        item.product.title,
        `Order ${orderId} item ${item.orderItemId} has invalid product.title`,
      );
      if (item.product.price !== undefined) {
        if (!isRecord(item.product.price)) {
          throw new Error(`Order ${orderId} item ${item.orderItemId} has invalid product.price`);
        }
        if (item.product.price.unitPrice !== undefined) {
          assertMoney(
            item.product.price.unitPrice,
            `Order ${orderId} item ${item.orderItemId} product.price.unitPrice`,
          );
        }
      }
    }
    if (item.fulfillment !== undefined) {
      if (!isRecord(item.fulfillment)) {
        throw new Error(`Order ${orderId} item ${item.orderItemId} has invalid fulfillment`);
      }
      assertOptionalFiniteNumber(
        item.fulfillment.quantityFulfilled,
        `Order ${orderId} item ${item.orderItemId} has invalid fulfillment.quantityFulfilled`,
      );
      assertOptionalFiniteNumber(
        item.fulfillment.quantityUnfulfilled,
        `Order ${orderId} item ${item.orderItemId} has invalid fulfillment.quantityUnfulfilled`,
      );
    }
    if (item.proceeds !== undefined) {
      if (!isRecord(item.proceeds)) {
        throw new Error(`Order ${orderId} item ${item.orderItemId} has invalid proceeds`);
      }
      if (item.proceeds.proceedsTotal !== undefined) {
        assertMoney(
          item.proceeds.proceedsTotal,
          `Order ${orderId} item ${item.orderItemId} proceeds.proceedsTotal`,
        );
      }
      assertBreakdowns(
        item.proceeds.breakdowns,
        `Order ${orderId} item ${item.orderItemId} proceeds.breakdowns`,
      );
    }
    assertOptionalStringArray(
      item.programs,
      `Order ${orderId} item ${item.orderItemId} has invalid programs`,
    );
  }

  if (order.packages !== undefined) {
    if (!Array.isArray(order.packages)) {
      throw new Error(`Order ${orderId} has invalid packages (expected array)`);
    }
    for (const pkg of order.packages) {
      if (
        !isRecord(pkg) ||
        typeof pkg.packageReferenceId !== "string" ||
        pkg.packageReferenceId.trim() === ""
      ) {
        throw new Error(`Order ${orderId} has a package missing valid packageReferenceId`);
      }
      assertOptionalString(
        pkg.carrier,
        `Order ${orderId} package ${pkg.packageReferenceId} has invalid carrier`,
      );
      assertOptionalString(
        pkg.trackingNumber,
        `Order ${orderId} package ${pkg.packageReferenceId} has invalid trackingNumber`,
      );
      assertOptionalString(
        pkg.shippingService,
        `Order ${orderId} package ${pkg.packageReferenceId} has invalid shippingService`,
      );
      parseTimestamp(pkg.createdTime);
      parseTimestamp(pkg.shipTime);
      if (pkg.packageStatus !== undefined) {
        if (!isRecord(pkg.packageStatus)) {
          throw new Error(
            `Order ${orderId} package ${pkg.packageReferenceId} has invalid packageStatus`,
          );
        }
        assertOptionalString(
          pkg.packageStatus.status,
          `Order ${orderId} package ${pkg.packageReferenceId} has invalid packageStatus.status`,
        );
        assertOptionalString(
          pkg.packageStatus.detailedStatus,
          `Order ${orderId} package ${pkg.packageReferenceId} has invalid packageStatus.detailedStatus`,
        );
      }
    }
  }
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
  assertOrderBoundary(order);
  const createdTime = parseTimestamp(order.createdTime);
  const lastUpdatedTime = parseTimestamp(order.lastUpdatedTime);
  if (!createdTime || !lastUpdatedTime) {
    throw new Error(`Order ${order.orderId} is missing valid createdTime or lastUpdatedTime`);
  }

  return db.transaction(async (tx) => {
    const selectExistingLocked = () =>
      tx
        .select({
          id: orders.id,
          lastUpdatedTime: orders.lastUpdatedTime,
        })
        .from(orders)
        .where(
          and(eq(orders.sellerAccountId, sellerAccountId), eq(orders.amazonOrderId, order.orderId)),
        )
        .for("update")
        .limit(1);

    const grandTotal = order.proceeds?.grandTotal;
    const grandTotalMinor = grandTotal
      ? toMinorUnits(grandTotal.amount, grandTotal.currencyCode)
      : null;
    const orderCurrency = grandTotal?.currencyCode ?? null;
    const now = new Date();
    const orderFields = {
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
    };

    const updateLockedOrder = async (existingRow: { id: string; lastUpdatedTime: Date }) => {
      if (existingRow.lastUpdatedTime.getTime() > lastUpdatedTime.getTime()) {
        return {
          saved: false as const,
          created: false as const,
          orderId: existingRow.id,
          skippedReason: "older_update" as const,
        };
      }
      const [updated] = await tx
        .update(orders)
        .set({ ...orderFields, updatedAt: now })
        .where(eq(orders.id, existingRow.id))
        .returning({ id: orders.id });
      if (!updated) {
        throw new Error(`Failed to update order ${order.orderId}`);
      }
      return { saved: true as const, orderId: updated.id };
    };

    const existing = await selectExistingLocked();
    let savedOrder: { id: string } | undefined;
    let created = false;

    if (existing[0]) {
      const updateResult = await updateLockedOrder(existing[0]);
      if (!updateResult.saved) {
        return updateResult;
      }
      savedOrder = { id: updateResult.orderId };
    } else {
      const [inserted] = await tx
        .insert(orders)
        .values({
          sellerAccountId,
          amazonOrderId: order.orderId,
          ...orderFields,
        })
        .onConflictDoNothing({
          target: [orders.sellerAccountId, orders.amazonOrderId],
        })
        .returning({ id: orders.id });

      if (inserted) {
        savedOrder = inserted;
        created = true;
      } else {
        // Another transaction committed this order after our initial select.
        const conflicted = await selectExistingLocked();
        if (!conflicted[0]) {
          throw new Error(`Failed to upsert order ${order.orderId}`);
        }
        const updateResult = await updateLockedOrder(conflicted[0]);
        if (!updateResult.saved) {
          return updateResult;
        }
        savedOrder = { id: updateResult.orderId };
      }
    }

    const proceedsToUpsert: ProceedsLineRow[] = [
      ...collectBreakdownLines(order.proceeds?.breakdowns, null),
    ];
    const keptItemIds: string[] = [];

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

      keptItemIds.push(savedItem.id);
      proceedsToUpsert.push(...collectBreakdownLines(item.proceeds?.breakdowns, savedItem.id));
    }

    const keptProceedsLineIds: string[] = [];
    for (const line of proceedsToUpsert) {
      const [savedLine] = await tx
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
        })
        .returning({ id: orderProceedsLines.id });

      if (!savedLine) {
        throw new Error(`Failed to upsert proceeds line ${line.type} for order ${order.orderId}`);
      }
      keptProceedsLineIds.push(savedLine.id);
    }

    const keptPackageIds: string[] = [];
    for (const pkg of order.packages ?? []) {
      const [savedPackage] = await tx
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
        })
        .returning({ id: orderPackages.id });

      if (!savedPackage) {
        throw new Error(
          `Failed to upsert package ${pkg.packageReferenceId} for order ${order.orderId}`,
        );
      }
      keptPackageIds.push(savedPackage.id);
    }

    await tx
      .delete(orderProceedsLines)
      .where(
        keptProceedsLineIds.length === 0
          ? eq(orderProceedsLines.orderId, savedOrder.id)
          : and(
              eq(orderProceedsLines.orderId, savedOrder.id),
              notInArray(orderProceedsLines.id, keptProceedsLineIds),
            ),
      );

    await tx
      .delete(orderItems)
      .where(
        keptItemIds.length === 0
          ? eq(orderItems.orderId, savedOrder.id)
          : and(eq(orderItems.orderId, savedOrder.id), notInArray(orderItems.id, keptItemIds)),
      );

    await tx
      .delete(orderPackages)
      .where(
        keptPackageIds.length === 0
          ? eq(orderPackages.orderId, savedOrder.id)
          : and(
              eq(orderPackages.orderId, savedOrder.id),
              notInArray(orderPackages.id, keptPackageIds),
            ),
      );

    await refreshOrderDisplayStatus(tx, sellerAccountId, [order.orderId]);

    return {
      saved: true,
      created,
      orderId: savedOrder.id,
    };
  });
}
