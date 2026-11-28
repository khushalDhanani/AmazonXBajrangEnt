// Synthetic data only: invented order IDs, SKUs, ASINs and amounts.
import type { Order } from "@amazonxbaj/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ensureSellerAccount,
  getOrderDetail,
  getOrderFinanceDetail,
  OrderNotFoundError,
  saveOrder,
  setOrderItemCostTreatment,
  skuCostVersions,
  upsertSkuCost,
} from "../index.ts";
import { createTestDatabase, type TestDatabase } from "../testing.ts";

function makeOrder(orderId: string, createdTime: string): Order {
  return {
    orderId,
    createdTime,
    lastUpdatedTime: createdTime,
    salesChannel: { channelName: "Amazon.in", marketplaceId: "A21TJRUUN4KGV" },
    fulfillment: { fulfillmentStatus: "SHIPPED", fulfilledBy: "MERCHANT" },
    orderItems: [
      {
        orderItemId: `${orderId}-item`,
        quantityOrdered: 3,
        product: { asin: "B0HISTORY1", sellerSku: "SYN-HIST-SKU" },
      },
    ],
  };
}

describe("cost history and per-item return marks", () => {
  let testDb: TestDatabase | null = null;
  let skipReason: string | null = null;

  beforeAll(async () => {
    try {
      testDb = await createTestDatabase();
    } catch (error) {
      skipReason = error instanceof Error ? error.message : String(error);
    }
  });

  afterAll(async () => {
    await testDb?.drop();
  });

  async function financeOf(sellerAccountId: string, orderUuid: string) {
    if (!testDb) throw new Error("missing testDb");
    const order = await getOrderDetail(testDb.db, orderUuid, sellerAccountId);
    if (!order) throw new Error("expected order");
    return getOrderFinanceDetail(
      testDb.db,
      sellerAccountId,
      order.amazonOrderId,
      order.items,
      order.fulfillmentStatus,
    );
  }

  it("keeps an older order on the cost version in force when it was bought", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason ?? "PostgreSQL unreachable");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "History store");
    const old = await saveOrder(
      db,
      account.id,
      makeOrder("408-HIST-0000001", "2026-01-01T00:00:00Z"),
    );

    const cost = {
      sellerAccountId: account.id,
      sku: "SYN-HIST-SKU",
      packagingMinor: 0n,
      gstRateBp: 0,
      gstMode: "exclusive" as const,
    };
    await upsertSkuCost(db, { ...cost, cogsMinor: 10000n });
    // First-time setup: an order bought before the first version still uses it.
    expect((await financeOf(account.id, old.orderId)).skuCosts.get("SYN-HIST-SKU")?.cogsMinor).toBe(
      10000n,
    );

    // A later order picks up a later edit; the older order keeps its version.
    const later = await saveOrder(
      db,
      account.id,
      makeOrder("408-HIST-0000002", "2099-01-01T00:00:00Z"),
    );
    await upsertSkuCost(db, { ...cost, cogsMinor: 25000n });
    const oldFinance = await financeOf(account.id, old.orderId);
    expect(oldFinance.skuCosts.get("SYN-HIST-SKU")?.cogsMinor).toBe(10000n);
    expect(oldFinance.currentSkuCosts.get("SYN-HIST-SKU")?.cogsMinor).toBe(25000n);
    expect(
      (await financeOf(account.id, later.orderId)).skuCosts.get("SYN-HIST-SKU")?.cogsMinor,
    ).toBe(25000n);

    const versions = await db.select().from(skuCostVersions);
    expect(versions.map((v) => v.cogsMinor)).toEqual([10000n, 25000n]);
  });

  it("saves, replaces and clears a per-item mark, and rejects items of other orders", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason ?? "PostgreSQL unreachable");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Marks store");
    const other = await ensureSellerAccount(db, "Other store");
    const saved = await saveOrder(
      db,
      account.id,
      makeOrder("408-MARK-0000001", "2026-01-01T00:00:00Z"),
    );
    const itemId = "408-MARK-0000001-item";

    await setOrderItemCostTreatment(db, account.id, "408-MARK-0000001", itemId, "recovered", 1);
    let state = (await financeOf(account.id, saved.orderId)).profit;
    // No Refund and no report row: not returned, so the mark has no effect yet.
    expect(state.isReturned).toBe(false);

    await expect(
      setOrderItemCostTreatment(db, other.id, "408-MARK-0000001", itemId, "lost", null),
    ).rejects.toBeInstanceOf(OrderNotFoundError);
    await expect(
      setOrderItemCostTreatment(db, account.id, "408-MARK-0000001", "not-an-item", "lost", null),
    ).rejects.toBeInstanceOf(OrderNotFoundError);
    await expect(
      setOrderItemCostTreatment(db, account.id, "408-MARK-0000001", itemId, "lost", -1),
    ).rejects.toThrow("Returned quantity");

    await setOrderItemCostTreatment(db, account.id, "408-MARK-0000001", itemId, null, null);
    state = (await financeOf(account.id, saved.orderId)).profit;
    expect(state.itemReturns).toEqual([]);
  });
});
