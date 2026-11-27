import type { Order } from "@amazonxbaj/shared";
import { count, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ensureSellerAccount,
  getOrderDetail,
  listOrders,
  orderReturns,
  orders,
  saveOrder,
  saveOrderReturns,
  type OrderReturnInput,
} from "../index.ts";
import { createTestDatabase, type TestDatabase } from "../testing.ts";

// Synthetic test orders and return events: not real Amazon data.
const SALES_CHANNEL = { marketplaceId: "A21TJRUUN4KGV", marketplaceName: "Amazon.in" };

function order(
  orderId: string,
  fulfilledBy: "MERCHANT" | "AMAZON",
  items: { sku: string; quantity?: number }[],
  packageStatuses: string[] = [],
): Order {
  return {
    orderId,
    createdTime: "2026-11-10T08:00:00.000Z",
    lastUpdatedTime: "2026-11-12T08:00:00.000Z",
    salesChannel: SALES_CHANNEL,
    fulfillment: { fulfillmentStatus: "SHIPPED", fulfilledBy },
    orderItems: items.map((item, index) => ({
      orderItemId: `${orderId}-item-${index}`,
      quantityOrdered: item.quantity,
      product: { sellerSku: item.sku },
    })),
    packages: packageStatuses.map((status, index) => ({
      packageReferenceId: `${orderId}-pkg-${index}`,
      packageStatus: { status: status as "DELIVERED" },
    })),
  };
}

function returned(
  amazonOrderId: string,
  sku: string,
  quantity: number | null,
  returnEventId: string,
  fulfillmentType: "MFN" | "FBA" = "FBA",
): OrderReturnInput {
  return {
    fulfillmentType,
    amazonOrderId,
    sku,
    asin: null,
    returnEventId,
    returnDate: new Date("2026-11-20T10:00:00.000Z"),
    quantity,
    reason: "DEFECTIVE",
    status: "Reimbursed",
    rmaId: null,
    refundAmountMinor: null,
    currency: null,
    reportType: "GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA",
  };
}

describe("order returns and derived return/delivery states", () => {
  let testDb: TestDatabase | null = null;

  beforeEach(async (ctx) => {
    try {
      testDb = await createTestDatabase();
    } catch (error: unknown) {
      ctx.skip(
        `PostgreSQL unreachable (${error instanceof Error ? error.message : String(error)})`,
      );
    }
  });

  afterEach(async () => {
    await testDb?.drop();
    testDb = null;
  });

  function database(): TestDatabase {
    if (!testDb) throw new Error("test database not created");
    return testDb;
  }

  async function stateOf(db: TestDatabase["db"], amazonOrderId: string) {
    const { rows } = await listOrders(db, { limit: 100, search: amazonOrderId });
    const row = rows.find((r) => r.amazonOrderId === amazonOrderId);
    return { returnState: row?.returnState, deliveryState: row?.deliveryState };
  }

  it("upserts return events: re-runs do not duplicate, separate events add up", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "Fixture store");
    const first = returned("408-0000000-0000001", "SKU-A", 1, "LPN-1");

    await saveOrderReturns(db, account.id, [first]);
    await saveOrderReturns(db, account.id, [{ ...first, status: "Unit returned to inventory" }]);
    await saveOrderReturns(db, account.id, [returned("408-0000000-0000001", "SKU-A", 1, "LPN-2")]);

    const rows = await db.select().from(orderReturns);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.returnEventId === "LPN-1")?.status).toBe(
      "Unit returned to inventory",
    );
    expect(await saveOrderReturns(db, account.id, [])).toBe(0);
  });

  it("partial return: fewer units returned than ordered", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "Fixture store");
    await saveOrder(
      db,
      account.id,
      order("408-0000000-0000002", "AMAZON", [{ sku: "SKU-A", quantity: 3 }]),
    );
    await saveOrderReturns(db, account.id, [returned("408-0000000-0000002", "SKU-A", 2, "LPN-1")]);

    expect(await stateOf(db, "408-0000000-0000002")).toEqual({
      returnState: "PARTIALLY_RETURNED",
      deliveryState: "UNKNOWN",
    });

    // A second return event for the remaining unit completes the return.
    await saveOrderReturns(db, account.id, [returned("408-0000000-0000002", "SKU-A", 1, "LPN-2")]);
    expect((await stateOf(db, "408-0000000-0000002")).returnState).toBe("RETURNED");
  });

  it("multi-item order: RETURNED only when every sku is fully returned", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "Fixture store");
    await saveOrder(
      db,
      account.id,
      order("408-0000000-0000003", "MERCHANT", [
        { sku: "SKU-A", quantity: 1 },
        { sku: "SKU-B", quantity: 2 },
      ]),
    );

    await saveOrderReturns(db, account.id, [
      returned("408-0000000-0000003", "SKU-A", 1, "RMA-1", "MFN"),
    ]);
    expect((await stateOf(db, "408-0000000-0000003")).returnState).toBe("PARTIALLY_RETURNED");

    await saveOrderReturns(db, account.id, [
      returned("408-0000000-0000003", "SKU-B", 2, "RMA-2", "MFN"),
    ]);
    expect((await stateOf(db, "408-0000000-0000003")).returnState).toBe("RETURNED");
  });

  it("an unknown ordered quantity never counts as fully returned", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "Fixture store");
    await saveOrder(db, account.id, order("408-0000000-0000004", "AMAZON", [{ sku: "SKU-A" }]));
    await saveOrderReturns(db, account.id, [returned("408-0000000-0000004", "SKU-A", 5, "LPN-1")]);
    expect((await stateOf(db, "408-0000000-0000004")).returnState).toBe("PARTIALLY_RETURNED");
  });

  it("no returns: no return state, and the stored order status is never changed", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "Fixture store");
    await saveOrder(
      db,
      account.id,
      order("408-0000000-0000005", "AMAZON", [{ sku: "SKU-A", quantity: 1 }]),
    );
    expect((await stateOf(db, "408-0000000-0000005")).returnState).toBeNull();

    await saveOrderReturns(db, account.id, [returned("408-0000000-0000005", "SKU-A", 1, "LPN-1")]);
    expect((await stateOf(db, "408-0000000-0000005")).returnState).toBe("RETURNED");
    const [stored] = await db
      .select({ status: orders.fulfillmentStatus })
      .from(orders)
      .where(eq(orders.amazonOrderId, "408-0000000-0000005"));
    expect(stored?.status).toBe("SHIPPED");
  });

  it("MERCHANT delivery: DELIVERED only when every package is DELIVERED; AMAZON is UNKNOWN", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "Fixture store");
    const line = [{ sku: "SKU-A", quantity: 1 }];
    await saveOrder(
      db,
      account.id,
      order("408-0000000-0000006", "MERCHANT", line, ["DELIVERED", "DELIVERED"]),
    );
    await saveOrder(
      db,
      account.id,
      order("408-0000000-0000007", "MERCHANT", line, ["DELIVERED", "IN_TRANSIT"]),
    );
    await saveOrder(db, account.id, order("408-0000000-0000008", "MERCHANT", line));
    await saveOrder(db, account.id, order("408-0000000-0000009", "AMAZON", line, ["DELIVERED"]));

    expect((await stateOf(db, "408-0000000-0000006")).deliveryState).toBe("DELIVERED");
    expect((await stateOf(db, "408-0000000-0000007")).deliveryState).toBeNull();
    expect((await stateOf(db, "408-0000000-0000008")).deliveryState).toBeNull();
    expect((await stateOf(db, "408-0000000-0000009")).deliveryState).toBe("UNKNOWN");
  });

  it("getOrderDetail returns the order's return events with both derived states", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "Fixture store");
    const saved = await saveOrder(
      db,
      account.id,
      order("408-0000000-0000010", "MERCHANT", [{ sku: "SKU-A", quantity: 2 }], ["DELIVERED"]),
    );
    await saveOrderReturns(db, account.id, [
      returned("408-0000000-0000010", "SKU-A", 1, "RMA-1", "MFN"),
      returned("408-0000000-0000099", "SKU-Z", 1, "RMA-9", "MFN"),
    ]);

    const detail = await getOrderDetail(db, saved.orderId);
    expect(detail?.returns.map((r) => r.returnEventId)).toEqual(["RMA-1"]);
    expect(detail?.returnState).toBe("PARTIALLY_RETURNED");
    expect(detail?.deliveryState).toBe("DELIVERED");
    const [total] = await db.select({ n: count() }).from(orderReturns);
    expect(total?.n).toBe(2);
  });
});
