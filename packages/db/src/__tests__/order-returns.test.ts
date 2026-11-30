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

// Synthetic orders and return events, except the order ID/SKU/ASIN/quantities of
// 171-6455966-0873155, the reported case (seller data only, no buyer data).
const SALES_CHANNEL = { marketplaceId: "A21TJRUUN4KGV", marketplaceName: "Amazon.in" };

function order(
  orderId: string,
  fulfilledBy: "MERCHANT" | "AMAZON",
  items: { sku: string; asin?: string; quantity?: number }[],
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
      product: { sellerSku: item.sku, asin: item.asin },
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
  overrides: Partial<OrderReturnInput> = {},
): OrderReturnInput {
  return {
    fulfillmentType: "MFN",
    amazonOrderId,
    sku,
    asin: null,
    returnEventId,
    returnDate: new Date("2026-11-25T18:30:00.000Z"),
    quantity,
    reason: "CR-QUALITY_UNACCEPTABLE",
    status: "Approved",
    resolution: "StandardRefund",
    rmaId: null,
    refundAmountMinor: null,
    currency: null,
    reportType: "GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE",
    ...overrides,
  };
}

describe("order returns and the displayed status", () => {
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

  async function statusOf(db: TestDatabase["db"], sellerAccountId: string, amazonOrderId: string) {
    const { rows } = await listOrders(db, { sellerAccountId, limit: 100, search: amazonOrderId });
    return rows.find((r) => r.amazonOrderId === amazonOrderId)?.displayStatus;
  }

  it("171-6455966-0873155: a delivered MFN order with a return shows RETURNED, not DELIVERED", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "Fixture store");
    const saved = await saveOrder(
      db,
      account.id,
      order(
        "171-6455966-0873155",
        "MERCHANT",
        [{ sku: "Memory Foam Pillow-p-1", asin: "B0HJ1WZSHY", quantity: 1 }],
        ["DELIVERED"],
      ),
    );
    expect(await statusOf(db, account.id, "171-6455966-0873155")).toBe("DELIVERED");

    await saveOrderReturns(db, account.id, [
      returned("171-6455966-0873155", "Memory Foam Pillow-p-1", 1, "Dbq5rTrMRRMA", {
        asin: "B0HJ1WZSHY",
        rmaId: "Dbq5rTrMRRMA",
      }),
    ]);

    expect(await statusOf(db, account.id, "171-6455966-0873155")).toBe("RETURNED");
    expect((await getOrderDetail(db, saved.orderId, account.id))?.displayStatus).toBe("RETURNED");
    const [storedOrder] = await db
      .select({ displayStatus: orders.displayStatus })
      .from(orders)
      .where(eq(orders.id, saved.orderId));
    expect(storedOrder?.displayStatus).toBe("RETURNED");
    const filtered = await listOrders(db, {
      sellerAccountId: account.id,
      limit: 100,
      status: "RETURNED",
    });
    expect(filtered.rows.map((r) => r.amazonOrderId)).toEqual(["171-6455966-0873155"]);
    expect(
      (await listOrders(db, { sellerAccountId: account.id, limit: 100, status: "DELIVERED" }))
        .total,
    ).toBe(0);
  });

  it("upserts return events: re-runs do not duplicate, separate events add up", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "Fixture store");
    const first = returned("408-0000000-0000001", "SKU-A", 1, "RMA-1");

    await saveOrderReturns(db, account.id, [first]);
    await saveOrderReturns(db, account.id, [{ ...first, status: "Closed" }]);
    await saveOrderReturns(db, account.id, [returned("408-0000000-0000001", "SKU-A", 1, "RMA-2")]);

    const rows = await db.select().from(orderReturns);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.returnEventId === "RMA-1")?.status).toBe("Closed");
    expect(await saveOrderReturns(db, account.id, [])).toBe(0);
  });

  it("partial return: fewer units returned than ordered, then complete", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "Fixture store");
    await saveOrder(
      db,
      account.id,
      order("408-0000000-0000002", "AMAZON", [{ sku: "SKU-A", quantity: 3 }]),
    );
    await saveOrderReturns(db, account.id, [
      returned("408-0000000-0000002", "SKU-A", 2, "LPN-1", { fulfillmentType: "FBA" }),
    ]);
    expect(await statusOf(db, account.id, "408-0000000-0000002")).toBe("PARTIALLY_RETURNED");

    await saveOrderReturns(db, account.id, [
      returned("408-0000000-0000002", "SKU-A", 1, "LPN-2", { fulfillmentType: "FBA" }),
    ]);
    expect(await statusOf(db, account.id, "408-0000000-0000002")).toBe("RETURNED");
  });

  it("multi-item order: RETURNED only when every item is fully returned", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "Fixture store");
    await saveOrder(
      db,
      account.id,
      order(
        "408-0000000-0000003",
        "MERCHANT",
        [
          { sku: "SKU-A", quantity: 1 },
          { sku: "SKU-B", quantity: 2 },
        ],
        ["DELIVERED"],
      ),
    );

    await saveOrderReturns(db, account.id, [returned("408-0000000-0000003", "SKU-A", 1, "RMA-1")]);
    expect(await statusOf(db, account.id, "408-0000000-0000003")).toBe("PARTIALLY_RETURNED");

    await saveOrderReturns(db, account.id, [returned("408-0000000-0000003", "SKU-B", 2, "RMA-2")]);
    expect(await statusOf(db, account.id, "408-0000000-0000003")).toBe("RETURNED");
  });

  it("matches a return on ASIN when the SKU text differs", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "Fixture store");
    await saveOrder(
      db,
      account.id,
      order("408-0000000-0000004", "MERCHANT", [{ sku: "SKU-A", asin: "B0TEST0001", quantity: 1 }]),
    );
    await saveOrderReturns(db, account.id, [
      returned("408-0000000-0000004", "sku-a-renamed", 1, "RMA-1", { asin: "B0TEST0001" }),
    ]);
    expect(await statusOf(db, account.id, "408-0000000-0000004")).toBe("RETURNED");
  });

  it("ReturnlessRefund rows are stored but never make an order returned", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "Fixture store");
    await saveOrder(
      db,
      account.id,
      order("408-0000000-0000005", "MERCHANT", [{ sku: "SKU-A", quantity: 1 }], ["DELIVERED"]),
    );
    await saveOrderReturns(db, account.id, [
      returned("408-0000000-0000005", "SKU-A", 1, "RMA-1", { resolution: "ReturnlessRefund" }),
    ]);
    expect(await statusOf(db, account.id, "408-0000000-0000005")).toBe("DELIVERED");
    const [stored] = await db.select({ n: count() }).from(orderReturns);
    expect(stored?.n).toBe(1);
  });

  it("an unknown ordered quantity never counts as fully returned", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "Fixture store");
    await saveOrder(db, account.id, order("408-0000000-0000006", "AMAZON", [{ sku: "SKU-A" }]));
    await saveOrderReturns(db, account.id, [returned("408-0000000-0000006", "SKU-A", 5, "RMA-1")]);
    expect(await statusOf(db, account.id, "408-0000000-0000006")).toBe("PARTIALLY_RETURNED");
  });

  it("without returns: MERCHANT all-delivered is DELIVERED; FBA or no tracking stays SHIPPED", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "Fixture store");
    const line = [{ sku: "SKU-A", quantity: 1 }];
    await saveOrder(
      db,
      account.id,
      order("408-0000000-0000007", "MERCHANT", line, ["DELIVERED", "DELIVERED"]),
    );
    await saveOrder(
      db,
      account.id,
      order("408-0000000-0000008", "MERCHANT", line, ["DELIVERED", "IN_TRANSIT"]),
    );
    await saveOrder(db, account.id, order("408-0000000-0000009", "MERCHANT", line));
    await saveOrder(db, account.id, order("408-0000000-0000010", "AMAZON", line, ["DELIVERED"]));

    expect(await statusOf(db, account.id, "408-0000000-0000007")).toBe("DELIVERED");
    expect(await statusOf(db, account.id, "408-0000000-0000008")).toBe("SHIPPED");
    expect(await statusOf(db, account.id, "408-0000000-0000009")).toBe("SHIPPED");
    expect(await statusOf(db, account.id, "408-0000000-0000010")).toBe("SHIPPED");
  });

  it("never changes the stored Amazon status, and the detail lists only this order's returns", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "Fixture store");
    const saved = await saveOrder(
      db,
      account.id,
      order("408-0000000-0000011", "MERCHANT", [{ sku: "SKU-A", quantity: 2 }], ["DELIVERED"]),
    );
    await saveOrderReturns(db, account.id, [
      returned("408-0000000-0000011", "SKU-A", 1, "RMA-1"),
      returned("408-0000000-0000099", "SKU-Z", 1, "RMA-9"),
    ]);

    const detail = await getOrderDetail(db, saved.orderId, account.id);
    expect(detail?.returns.map((r) => r.returnEventId)).toEqual(["RMA-1"]);
    expect(detail?.displayStatus).toBe("PARTIALLY_RETURNED");
    const [stored] = await db
      .select({ status: orders.fulfillmentStatus })
      .from(orders)
      .where(eq(orders.amazonOrderId, "408-0000000-0000011"));
    expect(stored?.status).toBe("SHIPPED");
  });
});
