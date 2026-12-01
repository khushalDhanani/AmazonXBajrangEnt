import type { Order, ProceedsBreakdown } from "@amazonxbaj/shared";
import { and, asc, eq, inArray, notInArray, sql } from "drizzle-orm";
import type { Database } from "./db.ts";
import { refreshOrderDisplayStatus } from "./display-status.ts";
import { toMinorUnits } from "./money.ts";
import { saveRawPayloads, type SaveRawPayloadResult } from "./redact.ts";
import { orderItems, orderPackages, orderProceedsLines, orders } from "./schema.ts";

const BATCH_CHUNK_SIZE = 500;

/**
 * The order's own data is invalid (missing or malformed fields, timestamps or amounts). Retrying
 * the same payload cannot succeed, unlike a database error.
 */
export class OrderValidationError extends Error {
  readonly orderId: string | null;

  constructor(orderId: string | null, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "OrderValidationError";
    this.orderId = orderId;
  }
}

export interface SaveOrderResult {
  saved: boolean;
  created: boolean;
  orderId: string;
  skippedReason?: "older_update";
}

export interface SaveOrderOptions {
  /** Also persist the PII-redacted raw payload inside the same transaction. */
  rawPayload?: {
    source: string;
    requestId?: string | null;
    fetchedAt?: Date;
  };
}

export interface SaveOrdersInputItem {
  order: Order;
  requestId?: string | null;
  fetchedAt?: Date;
}

export interface SaveOrdersOptions {
  /** Persist PII-redacted raw payloads inside the same transaction under this source. */
  rawPayloadSource?: string;
}

export interface SaveOrdersItemResult extends SaveOrderResult {
  rawPayload?: SaveRawPayloadResult;
}

interface ProceedsLineRow {
  orderItemId: string | null;
  type: string;
  subtype: string | null;
  amountMinor: bigint;
  currency: string;
}

/** `context` names the order and field, e.g. "Order X has invalid createdTime". */
function parseTimestamp(value: unknown, context: string): Date | null {
  if (value === undefined) return null;
  if (typeof value !== "string") {
    throw new Error(`${context} (expected string)`);
  }
  if (value.length === 0) return null;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    throw new Error(`${context} (invalid timestamp: ${value})`);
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
      parseTimestamp(
        order.fulfillment.shipByWindow.latestDateTime,
        `Order ${orderId} has invalid fulfillment.shipByWindow.latestDateTime`,
      );
    }
    if (order.fulfillment.deliverByWindow !== undefined) {
      if (!isRecord(order.fulfillment.deliverByWindow)) {
        throw new Error(`Order ${orderId} has invalid fulfillment.deliverByWindow`);
      }
      parseTimestamp(
        order.fulfillment.deliverByWindow.latestDateTime,
        `Order ${orderId} has invalid fulfillment.deliverByWindow.latestDateTime`,
      );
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
      parseTimestamp(
        pkg.createdTime,
        `Order ${orderId} package ${pkg.packageReferenceId} has invalid createdTime`,
      );
      parseTimestamp(
        pkg.shipTime,
        `Order ${orderId} package ${pkg.packageReferenceId} has invalid shipTime`,
      );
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

type DbTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

interface PreparedOrderFields {
  sellerOrderId: string | null;
  marketplaceId: string | null;
  createdTime: Date;
  lastUpdatedTime: Date;
  fulfillmentStatus: string | null;
  fulfilledBy: string | null;
  serviceLevel: string | null;
  shipByLatest: Date | null;
  deliverByLatest: Date | null;
  programs: string[] | null;
  grandTotalMinor: bigint | null;
  currency: string | null;
}

interface PreparedOrderItem {
  amazonOrderItemId: string;
  asin: string | null;
  sku: string | null;
  title: string | null;
  quantityOrdered: number | null;
  quantityFulfilled: number | null;
  quantityUnfulfilled: number | null;
  unitPriceMinor: bigint | null;
  proceedsTotalMinor: bigint | null;
  currency: string | null;
  programs: string[] | null;
  breakdowns: ProceedsBreakdown[] | undefined;
}

interface PreparedOrderPackage {
  packageReferenceId: string;
  carrier: string | null;
  trackingNumber: string | null;
  shippingService: string | null;
  status: string | null;
  detailedStatus: string | null;
  packageCreatedTime: Date | null;
  shipTime: Date | null;
}

interface PreparedOrderWrite {
  amazonOrderId: string;
  createdTime: Date;
  lastUpdatedTime: Date;
  orderFields: PreparedOrderFields;
  orderProceeds: ProceedsLineRow[];
  items: PreparedOrderItem[];
  packages: PreparedOrderPackage[];
}

function chunkArray<T>(items: readonly T[], size = BATCH_CHUNK_SIZE): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function compareTextAsc(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function prepareOrderWrite(order: Order): PreparedOrderWrite {
  assertOrderBoundary(order);
  const createdTime = parseTimestamp(
    order.createdTime,
    `Order ${order.orderId} has invalid createdTime`,
  );
  const lastUpdatedTime = parseTimestamp(
    order.lastUpdatedTime,
    `Order ${order.orderId} has invalid lastUpdatedTime`,
  );
  if (!createdTime || !lastUpdatedTime) {
    throw new Error(`Order ${order.orderId} is missing valid createdTime or lastUpdatedTime`);
  }

  const grandTotal = order.proceeds?.grandTotal;
  const grandTotalMinor = grandTotal
    ? toMinorUnits(grandTotal.amount, grandTotal.currencyCode)
    : null;

  const itemsById = new Map<string, PreparedOrderItem>();
  for (const item of order.orderItems) {
    const unitPrice = item.product?.price?.unitPrice;
    const proceedsTotal = item.proceeds?.proceedsTotal;
    const itemCurrency = unitPrice?.currencyCode ?? proceedsTotal?.currencyCode ?? null;
    itemsById.set(item.orderItemId, {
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
      breakdowns: item.proceeds?.breakdowns,
    });
  }

  const packagesByRef = new Map<string, PreparedOrderPackage>();
  for (const pkg of order.packages ?? []) {
    packagesByRef.set(pkg.packageReferenceId, {
      packageReferenceId: pkg.packageReferenceId,
      carrier: pkg.carrier ?? null,
      trackingNumber: pkg.trackingNumber ?? null,
      shippingService: pkg.shippingService ?? null,
      status: pkg.packageStatus?.status ?? null,
      detailedStatus: pkg.packageStatus?.detailedStatus ?? null,
      packageCreatedTime: parseTimestamp(
        pkg.createdTime,
        `Order ${order.orderId} package ${pkg.packageReferenceId} has invalid createdTime`,
      ),
      shipTime: parseTimestamp(
        pkg.shipTime,
        `Order ${order.orderId} package ${pkg.packageReferenceId} has invalid shipTime`,
      ),
    });
  }

  return {
    amazonOrderId: order.orderId,
    createdTime,
    lastUpdatedTime,
    orderFields: {
      sellerOrderId: resolveSellerOrderId(order),
      marketplaceId: order.salesChannel.marketplaceId ?? null,
      createdTime,
      lastUpdatedTime,
      fulfillmentStatus: order.fulfillment?.fulfillmentStatus ?? null,
      fulfilledBy: order.fulfillment?.fulfilledBy ?? null,
      serviceLevel: order.fulfillment?.fulfillmentServiceLevel ?? null,
      shipByLatest: parseTimestamp(
        order.fulfillment?.shipByWindow?.latestDateTime,
        `Order ${order.orderId} has invalid fulfillment.shipByWindow.latestDateTime`,
      ),
      deliverByLatest: parseTimestamp(
        order.fulfillment?.deliverByWindow?.latestDateTime,
        `Order ${order.orderId} has invalid fulfillment.deliverByWindow.latestDateTime`,
      ),
      programs: order.programs ?? null,
      grandTotalMinor,
      currency: grandTotal?.currencyCode ?? null,
    },
    orderProceeds: collectBreakdownLines(order.proceeds?.breakdowns, null),
    items: [...itemsById.values()],
    packages: [...packagesByRef.values()],
  };
}

async function lockExistingOrders(
  tx: DbTransaction,
  sellerAccountId: string,
  sortedOrderIds: readonly string[],
): Promise<Map<string, { id: string; lastUpdatedTime: Date }>> {
  const existingMap = new Map<string, { id: string; lastUpdatedTime: Date }>();
  for (const chunk of chunkArray(sortedOrderIds)) {
    const rows = await tx
      .select({
        id: orders.id,
        amazonOrderId: orders.amazonOrderId,
        lastUpdatedTime: orders.lastUpdatedTime,
      })
      .from(orders)
      .where(and(eq(orders.sellerAccountId, sellerAccountId), inArray(orders.amazonOrderId, chunk)))
      .orderBy(asc(orders.amazonOrderId))
      .for("update");
    for (const row of rows) {
      existingMap.set(row.amazonOrderId, { id: row.id, lastUpdatedTime: row.lastUpdatedTime });
    }
  }
  return existingMap;
}

async function batchUpdateOrderHeaders(
  tx: DbTransaction,
  sellerAccountId: string,
  entries: readonly PreparedOrderWrite[],
  now: Date,
): Promise<{ id: string; amazonOrderId: string }[]> {
  const updated: { id: string; amazonOrderId: string }[] = [];
  for (const chunk of chunkArray(entries)) {
    const rows = await tx
      .insert(orders)
      .values(
        chunk.map((entry) => ({
          sellerAccountId,
          amazonOrderId: entry.amazonOrderId,
          ...entry.orderFields,
          updatedAt: now,
        })),
      )
      .onConflictDoUpdate({
        target: [orders.sellerAccountId, orders.amazonOrderId],
        set: {
          sellerOrderId: sql`excluded.seller_order_id`,
          marketplaceId: sql`excluded.marketplace_id`,
          createdTime: sql`excluded.created_time`,
          lastUpdatedTime: sql`excluded.last_updated_time`,
          fulfillmentStatus: sql`excluded.fulfillment_status`,
          fulfilledBy: sql`excluded.fulfilled_by`,
          serviceLevel: sql`excluded.service_level`,
          shipByLatest: sql`excluded.ship_by_latest`,
          deliverByLatest: sql`excluded.deliver_by_latest`,
          programs: sql`excluded.programs`,
          grandTotalMinor: sql`excluded.grand_total_minor`,
          currency: sql`excluded.currency`,
          updatedAt: sql`excluded.updated_at`,
        },
      })
      .returning({ id: orders.id, amazonOrderId: orders.amazonOrderId });
    updated.push(...rows);
  }
  return updated;
}

/**
 * Idempotently persists a batch of Orders (and optionally their raw payloads) in one transaction
 * using multi-row upserts for orders, items, proceeds lines, packages, and raw payloads.
 * Never overwrites a stored order that has a newer `last_updated_time`.
 */
export async function saveOrders(
  db: Database,
  sellerAccountId: string,
  items: readonly SaveOrdersInputItem[],
  options?: SaveOrdersOptions,
): Promise<SaveOrdersItemResult[]> {
  if (items.length === 0) return [];

  const preparedByInput = items.map((item) => {
    try {
      return prepareOrderWrite(item.order);
    } catch (error: unknown) {
      const orderId = typeof item.order?.orderId === "string" ? item.order.orderId : null;
      throw new OrderValidationError(
        orderId,
        error instanceof Error ? error.message : String(error),
        { cause: error },
      );
    }
  });

  // Collapse duplicate amazonOrderIds within one batch so multi-row INSERT ... ON CONFLICT never
  // affects the same row twice; keep newest lastUpdatedTime (ties: last occurrence).
  const winnerByOrderId = new Map<string, { winnerIndex: number; prepared: PreparedOrderWrite }>();
  for (let i = 0; i < preparedByInput.length; i += 1) {
    const prepared = preparedByInput[i];
    if (!prepared) continue;
    const prev = winnerByOrderId.get(prepared.amazonOrderId);
    if (!prev || prepared.lastUpdatedTime.getTime() > prev.prepared.lastUpdatedTime.getTime()) {
      winnerByOrderId.set(prepared.amazonOrderId, { winnerIndex: i, prepared });
    }
  }

  // Sort deterministically by amazonOrderId so concurrent multi-order transactions acquire row locks
  // in identical order without deadlocks.
  const sortedWinners = [...winnerByOrderId.values()].sort((a, b) =>
    compareTextAsc(a.prepared.amazonOrderId, b.prepared.amazonOrderId),
  );
  const rawPayloadSource = options?.rawPayloadSource;

  return db.transaction(async (tx) => {
    const now = new Date();
    const rawResults = rawPayloadSource
      ? await saveRawPayloads(
          tx,
          items.map((item) => ({
            sellerAccountId,
            source: rawPayloadSource,
            externalId: item.order.orderId,
            requestId: item.requestId ?? null,
            payload: item.order,
            fetchedAt: item.fetchedAt ?? now,
          })),
        )
      : undefined;

    const existingMap = await lockExistingOrders(
      tx,
      sellerAccountId,
      sortedWinners.map((entry) => entry.prepared.amazonOrderId),
    );

    const outcomeByOrderId = new Map<string, SaveOrderResult>();
    const writtenOrders: { orderUuid: string; prepared: PreparedOrderWrite }[] = [];
    const toUpdate: PreparedOrderWrite[] = [];
    const toInsert: PreparedOrderWrite[] = [];

    for (const { prepared } of sortedWinners) {
      const existingRow = existingMap.get(prepared.amazonOrderId);
      if (!existingRow) {
        toInsert.push(prepared);
      } else if (existingRow.lastUpdatedTime.getTime() > prepared.lastUpdatedTime.getTime()) {
        outcomeByOrderId.set(prepared.amazonOrderId, {
          saved: false,
          created: false,
          orderId: existingRow.id,
          skippedReason: "older_update",
        });
      } else {
        toUpdate.push(prepared);
      }
    }

    if (toUpdate.length > 0) {
      const preparedById = new Map(toUpdate.map((entry) => [entry.amazonOrderId, entry]));
      const updatedRows = await batchUpdateOrderHeaders(tx, sellerAccountId, toUpdate, now);
      if (updatedRows.length !== toUpdate.length) {
        throw new Error(
          `Expected ${toUpdate.length} updated order rows, got ${updatedRows.length}`,
        );
      }
      for (const row of updatedRows) {
        const prepared = preparedById.get(row.amazonOrderId);
        if (!prepared) continue;
        outcomeByOrderId.set(row.amazonOrderId, { saved: true, created: false, orderId: row.id });
        writtenOrders.push({ orderUuid: row.id, prepared });
      }
    }

    if (toInsert.length > 0) {
      const preparedById = new Map(toInsert.map((entry) => [entry.amazonOrderId, entry]));
      const insertedSet = new Set<string>();
      for (const chunk of chunkArray(toInsert)) {
        const rows = await tx
          .insert(orders)
          .values(
            chunk.map((entry) => ({
              sellerAccountId,
              amazonOrderId: entry.amazonOrderId,
              ...entry.orderFields,
            })),
          )
          .onConflictDoNothing({ target: [orders.sellerAccountId, orders.amazonOrderId] })
          .returning({ id: orders.id, amazonOrderId: orders.amazonOrderId });
        for (const row of rows) {
          insertedSet.add(row.amazonOrderId);
          const prepared = preparedById.get(row.amazonOrderId);
          if (!prepared) continue;
          outcomeByOrderId.set(row.amazonOrderId, { saved: true, created: true, orderId: row.id });
          writtenOrders.push({ orderUuid: row.id, prepared });
        }
      }

      const conflicted = toInsert.filter((entry) => !insertedSet.has(entry.amazonOrderId));
      if (conflicted.length > 0) {
        // Concurrent transactions inserted these orders after our initial lock query.
        const conflictedExisting = await lockExistingOrders(
          tx,
          sellerAccountId,
          conflicted.map((entry) => entry.amazonOrderId),
        );
        const conflictedToUpdate: PreparedOrderWrite[] = [];
        for (const prepared of conflicted) {
          const existingRow = conflictedExisting.get(prepared.amazonOrderId);
          if (!existingRow) {
            throw new Error(`Failed to upsert order ${prepared.amazonOrderId}`);
          }
          if (existingRow.lastUpdatedTime.getTime() > prepared.lastUpdatedTime.getTime()) {
            outcomeByOrderId.set(prepared.amazonOrderId, {
              saved: false,
              created: false,
              orderId: existingRow.id,
              skippedReason: "older_update",
            });
          } else {
            conflictedToUpdate.push(prepared);
          }
        }
        if (conflictedToUpdate.length > 0) {
          const updatedRows = await batchUpdateOrderHeaders(
            tx,
            sellerAccountId,
            conflictedToUpdate,
            now,
          );
          for (const row of updatedRows) {
            const prepared = preparedById.get(row.amazonOrderId);
            if (!prepared) continue;
            outcomeByOrderId.set(row.amazonOrderId, {
              saved: true,
              created: false,
              orderId: row.id,
            });
            writtenOrders.push({ orderUuid: row.id, prepared });
          }
        }
      }
    }

    if (writtenOrders.length > 0) {
      const writtenOrderUuids = writtenOrders.map((entry) => entry.orderUuid);
      const writtenAmazonOrderIds = writtenOrders.map((entry) => entry.prepared.amazonOrderId);

      // 1. Multi-row upsert all items across written orders.
      const itemInputs: { orderUuid: string; item: PreparedOrderItem }[] = [];
      for (const { orderUuid, prepared } of writtenOrders) {
        for (const item of prepared.items) {
          itemInputs.push({ orderUuid, item });
        }
      }

      const keptItemIds: string[] = [];
      const itemIdByOrderAndAmazonItemId = new Map<string, string>();
      for (const chunk of chunkArray(itemInputs)) {
        const savedItems = await tx
          .insert(orderItems)
          .values(
            chunk.map(({ orderUuid, item }) => ({
              sellerAccountId,
              orderId: orderUuid,
              amazonOrderItemId: item.amazonOrderItemId,
              asin: item.asin,
              sku: item.sku,
              title: item.title,
              quantityOrdered: item.quantityOrdered,
              quantityFulfilled: item.quantityFulfilled,
              quantityUnfulfilled: item.quantityUnfulfilled,
              unitPriceMinor: item.unitPriceMinor,
              proceedsTotalMinor: item.proceedsTotalMinor,
              currency: item.currency,
              programs: item.programs,
              updatedAt: now,
            })),
          )
          .onConflictDoUpdate({
            target: [orderItems.orderId, orderItems.amazonOrderItemId],
            set: {
              asin: sql`excluded.asin`,
              sku: sql`excluded.sku`,
              title: sql`excluded.title`,
              quantityOrdered: sql`excluded.quantity_ordered`,
              quantityFulfilled: sql`excluded.quantity_fulfilled`,
              quantityUnfulfilled: sql`excluded.quantity_unfulfilled`,
              unitPriceMinor: sql`excluded.unit_price_minor`,
              proceedsTotalMinor: sql`excluded.proceeds_total_minor`,
              currency: sql`excluded.currency`,
              programs: sql`excluded.programs`,
              updatedAt: sql`excluded.updated_at`,
            },
          })
          .returning({
            id: orderItems.id,
            orderId: orderItems.orderId,
            amazonOrderItemId: orderItems.amazonOrderItemId,
          });
        if (savedItems.length !== chunk.length) {
          throw new Error(`Expected ${chunk.length} saved order items, got ${savedItems.length}`);
        }
        for (const savedItem of savedItems) {
          keptItemIds.push(savedItem.id);
          itemIdByOrderAndAmazonItemId.set(
            `${savedItem.orderId}\0${savedItem.amazonOrderItemId}`,
            savedItem.id,
          );
        }
      }

      // 2. Multi-row upsert all order-level & item-level proceeds lines (deduped last-wins on conflict key).
      const proceedsByKey = new Map<
        string,
        {
          sellerAccountId: string;
          orderId: string;
          orderItemId: string | null;
          type: string;
          subtype: string | null;
          amountMinor: bigint;
          currency: string;
          updatedAt: Date;
        }
      >();
      for (const { orderUuid, prepared } of writtenOrders) {
        const pushProceeds = (lines: readonly ProceedsLineRow[]) => {
          for (const line of lines) {
            const key = JSON.stringify([orderUuid, line.orderItemId, line.type, line.subtype]);
            proceedsByKey.set(key, {
              sellerAccountId,
              orderId: orderUuid,
              orderItemId: line.orderItemId,
              type: line.type,
              subtype: line.subtype,
              amountMinor: line.amountMinor,
              currency: line.currency,
              updatedAt: now,
            });
          }
        };
        pushProceeds(prepared.orderProceeds);
        for (const item of prepared.items) {
          const itemUuid = itemIdByOrderAndAmazonItemId.get(
            `${orderUuid}\0${item.amazonOrderItemId}`,
          );
          if (!itemUuid) {
            throw new Error(`Missing persisted item id for ${item.amazonOrderItemId}`);
          }
          pushProceeds(collectBreakdownLines(item.breakdowns, itemUuid));
        }
      }

      const proceedsRows = [...proceedsByKey.values()];
      const keptProceedsLineIds: string[] = [];
      for (const chunk of chunkArray(proceedsRows)) {
        const savedLines = await tx
          .insert(orderProceedsLines)
          .values(chunk)
          .onConflictDoUpdate({
            target: [
              orderProceedsLines.orderId,
              orderProceedsLines.orderItemId,
              orderProceedsLines.type,
              orderProceedsLines.subtype,
            ],
            set: {
              amountMinor: sql`excluded.amount_minor`,
              currency: sql`excluded.currency`,
              updatedAt: sql`excluded.updated_at`,
            },
          })
          .returning({ id: orderProceedsLines.id });
        if (savedLines.length !== chunk.length) {
          throw new Error(
            `Expected ${chunk.length} saved proceeds lines, got ${savedLines.length}`,
          );
        }
        for (const line of savedLines) {
          keptProceedsLineIds.push(line.id);
        }
      }

      // 3. Multi-row upsert all packages across written orders.
      const packageRows = writtenOrders.flatMap(({ orderUuid, prepared }) =>
        prepared.packages.map((pkg) => ({
          sellerAccountId,
          orderId: orderUuid,
          packageReferenceId: pkg.packageReferenceId,
          carrier: pkg.carrier,
          trackingNumber: pkg.trackingNumber,
          shippingService: pkg.shippingService,
          status: pkg.status,
          detailedStatus: pkg.detailedStatus,
          packageCreatedTime: pkg.packageCreatedTime,
          shipTime: pkg.shipTime,
          updatedAt: now,
        })),
      );
      const keptPackageIds: string[] = [];
      for (const chunk of chunkArray(packageRows)) {
        const savedPackages = await tx
          .insert(orderPackages)
          .values(chunk)
          .onConflictDoUpdate({
            target: [orderPackages.orderId, orderPackages.packageReferenceId],
            set: {
              carrier: sql`excluded.carrier`,
              trackingNumber: sql`excluded.tracking_number`,
              shippingService: sql`excluded.shipping_service`,
              status: sql`excluded.status`,
              detailedStatus: sql`excluded.detailed_status`,
              packageCreatedTime: sql`excluded.package_created_time`,
              shipTime: sql`excluded.ship_time`,
              updatedAt: sql`excluded.updated_at`,
            },
          })
          .returning({ id: orderPackages.id });
        if (savedPackages.length !== chunk.length) {
          throw new Error(`Expected ${chunk.length} saved packages, got ${savedPackages.length}`);
        }
        for (const pkg of savedPackages) {
          keptPackageIds.push(pkg.id);
        }
      }

      // 4. Bulk-delete disappeared proceeds lines, items, and packages across all written orders.
      await tx
        .delete(orderProceedsLines)
        .where(
          keptProceedsLineIds.length === 0
            ? inArray(orderProceedsLines.orderId, writtenOrderUuids)
            : and(
                inArray(orderProceedsLines.orderId, writtenOrderUuids),
                notInArray(orderProceedsLines.id, keptProceedsLineIds),
              ),
        );

      await tx
        .delete(orderItems)
        .where(
          keptItemIds.length === 0
            ? inArray(orderItems.orderId, writtenOrderUuids)
            : and(
                inArray(orderItems.orderId, writtenOrderUuids),
                notInArray(orderItems.id, keptItemIds),
              ),
        );

      await tx
        .delete(orderPackages)
        .where(
          keptPackageIds.length === 0
            ? inArray(orderPackages.orderId, writtenOrderUuids)
            : and(
                inArray(orderPackages.orderId, writtenOrderUuids),
                notInArray(orderPackages.id, keptPackageIds),
              ),
        );

      // 5. Refresh derived display_status once across all written orders in this transaction.
      await refreshOrderDisplayStatus(tx, sellerAccountId, writtenAmazonOrderIds);
    }

    return preparedByInput.map((prepared, index): SaveOrdersItemResult => {
      const winner = winnerByOrderId.get(prepared.amazonOrderId);
      const outcome = outcomeByOrderId.get(prepared.amazonOrderId);
      if (!winner || !outcome) {
        throw new Error(`Missing save outcome for order ${prepared.amazonOrderId}`);
      }
      const rawPayload = rawResults?.[index];
      const base: SaveOrdersItemResult =
        winner.winnerIndex === index
          ? outcome
          : {
              saved: false,
              created: false,
              orderId: outcome.orderId,
              skippedReason: "older_update",
            };
      return rawPayload ? { ...base, rawPayload } : base;
    });
  });
}

/**
 * Idempotently persists an Order and its items, proceeds lines, and packages in one transaction
 * using multi-row upserts. Never overwrites a stored order that has a newer `last_updated_time`.
 */
export async function saveOrder(
  db: Database,
  sellerAccountId: string,
  order: Order,
): Promise<SaveOrderResult>;
export async function saveOrder(
  db: Database,
  sellerAccountId: string,
  order: Order,
  options: SaveOrderOptions,
): Promise<SaveOrdersItemResult>;
export async function saveOrder(
  db: Database,
  sellerAccountId: string,
  order: Order,
  options?: SaveOrderOptions,
): Promise<SaveOrderResult | SaveOrdersItemResult> {
  const [result] = await saveOrders(
    db,
    sellerAccountId,
    [
      {
        order,
        requestId: options?.rawPayload?.requestId,
        fetchedAt: options?.rawPayload?.fetchedAt,
      },
    ],
    options?.rawPayload ? { rawPayloadSource: options.rawPayload.source } : undefined,
  );
  if (!result) {
    throw new Error(`Failed to save order ${order.orderId}`);
  }
  return result;
}
