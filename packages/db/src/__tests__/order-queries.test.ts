import type { Order } from "@amazonxbaj/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  acquireLease,
  ensureSellerAccount,
  getOrderDetail,
  listOrders,
  listOrdersSyncStatus,
  markSyncFailure,
  markSyncSuccess,
  saveOrder,
} from "../index.ts";
import { createTestDatabase, type TestDatabase } from "../testing.ts";

const SALES_CHANNEL = { marketplaceId: "A21TJRUUN4KGV", marketplaceName: "Amazon.in" };

const WITH_TOTAL: Order = {
  orderId: "408-0000101-0000101",
  orderAliases: [{ aliasId: "SELLER-REF-101", aliasType: "SELLER_ORDER_ID" }],
  createdTime: "2026-11-20T08:00:00.000Z",
  lastUpdatedTime: "2026-11-20T09:00:00.000Z",
  salesChannel: SALES_CHANNEL,
  fulfillment: { fulfillmentStatus: "SHIPPED", fulfilledBy: "MERCHANT" },
  proceeds: {
    grandTotal: { amount: "1234.56", currencyCode: "INR" },
    breakdowns: [{ type: "SHIPPING", monetaryAmount: { amount: "40.00", currencyCode: "INR" } }],
  },
  orderItems: [
    {
      orderItemId: "item-b",
      quantityOrdered: 1,
      product: {
        sellerSku: "SKU-B",
        price: { unitPrice: { amount: "0.01", currencyCode: "INR" } },
      },
      proceeds: {
        breakdowns: [
          { type: "ITEM", monetaryAmount: { amount: "1000.00", currencyCode: "INR" } },
          { type: "DISCOUNT", monetaryAmount: { amount: "-50.00", currencyCode: "INR" } },
        ],
      },
    },
    { orderItemId: "item-a", quantityOrdered: 2 },
  ],
  packages: [{ packageReferenceId: "pkg-1", carrier: "ATS", packageStatus: { status: "SHIPPED" } }],
};

const WITHOUT_TOTAL: Order = {
  orderId: "408-0000102-0000102",
  createdTime: "2026-11-22T08:00:00.000Z",
  lastUpdatedTime: "2026-11-22T09:00:00.000Z",
  salesChannel: SALES_CHANNEL,
  orderItems: [],
};

describe("order queries", () => {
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

  it("lists newest orders first with line-item counts and keeps a missing grand total as null", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "My store");
    await saveOrder(db, account.id, WITH_TOTAL);
    await saveOrder(db, account.id, WITHOUT_TOTAL);

    const list = await listOrders(db, { limit: 10 });

    expect(list.total).toBe(2);
    expect(list.rows.map((row) => row.amazonOrderId)).toEqual([
      WITHOUT_TOTAL.orderId,
      WITH_TOTAL.orderId,
    ]);
    expect(list.rows[0]).toMatchObject({
      lineItemCount: 0,
      grandTotalMinor: null,
      currency: null,
      sellerOrderId: null,
    });
    expect(list.rows[1]).toMatchObject({
      lineItemCount: 2,
      grandTotalMinor: 123456n,
      currency: "INR",
      sellerOrderId: "SELLER-REF-101",
      fulfillmentStatus: "SHIPPED",
    });
  });

  it("applies the limit but still reports the full total", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "My store");
    await saveOrder(db, account.id, WITH_TOTAL);
    await saveOrder(db, account.id, WITHOUT_TOTAL);

    const list = await listOrders(db, { limit: 1 });

    expect(list.total).toBe(2);
    expect(list.rows).toHaveLength(1);
    await expect(listOrders(db, { limit: 0 })).rejects.toThrow(/limit/);
  });

  it("returns an order with items, proceeds lines and packages, or null when unknown", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "My store");
    const saved = await saveOrder(db, account.id, WITH_TOTAL);

    const detail = await getOrderDetail(db, saved.orderId);

    expect(detail?.amazonOrderId).toBe(WITH_TOTAL.orderId);
    expect(detail?.items.map((item) => item.amazonOrderItemId)).toEqual(["item-a", "item-b"]);
    expect(detail?.items[1]?.unitPriceMinor).toBe(1n);
    expect(
      detail?.proceedsLines.map((line) => [line.orderItemId === null, line.type, line.amountMinor]),
    ).toEqual([
      [true, "SHIPPING", 4000n],
      [false, "DISCOUNT", -5000n],
      [false, "ITEM", 100000n],
    ]);
    expect(detail?.packages.map((pkg) => pkg.packageReferenceId)).toEqual(["pkg-1"]);

    expect(await getOrderDetail(db, "00000000-0000-4000-8000-000000000000")).toBeNull();
  });

  it("reports orders sync status per account, including accounts that never synced", async () => {
    const { db } = database();
    const synced = await ensureSellerAccount(db, "Synced store");
    const never = await ensureSellerAccount(db, "New store");
    const successAt = new Date("2026-11-20T00:00:00.000Z");
    await acquireLease(db, synced.id, "orders", 60);
    await markSyncSuccess(db, synced.id, "orders", successAt);
    await markSyncFailure(db, synced.id, "orders", "1 of 2 order(s) failed to save");

    const status = await listOrdersSyncStatus(db);

    expect(status).toHaveLength(2);
    const syncedStatus = status.find((row) => row.sellerAccountId === synced.id);
    expect(syncedStatus?.sellerAccountName).toBe("Synced store");
    expect(syncedStatus?.lastSuccessAt).toBeInstanceOf(Date);
    expect(syncedStatus?.lastError).toBe("1 of 2 order(s) failed to save");
    expect(status.find((row) => row.sellerAccountId === never.id)).toMatchObject({
      sellerAccountName: "New store",
      lastSuccessAt: null,
      lastError: null,
    });
  });
});
