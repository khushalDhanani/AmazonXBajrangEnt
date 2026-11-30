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
  SkuCostInputError,
  skuCosts,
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

  it("on the same effective date the later save wins, for a past order and the current row", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason ?? "PostgreSQL unreachable");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Tie store");
    const order = await saveOrder(
      db,
      account.id,
      makeOrder("408-TIE-00000001", "2026-06-01T00:00:00Z"),
    );
    const save = (cogsMinor: bigint) =>
      upsertSkuCost(db, {
        sellerAccountId: account.id,
        sku: "SYN-HIST-SKU",
        cogsMinor,
        effectiveFrom: new Date("2026-05-01T00:00:00+05:30"),
      });
    await save(11000n);
    const second = await save(22000n);

    const finance = await financeOf(account.id, order.orderId);
    expect(finance.skuCosts.get("SYN-HIST-SKU")?.cogsMinor).toBe(22000n);
    expect(second.cogsMinor).toBe(22000n);
    expect(finance.currentSkuCosts.get("SYN-HIST-SKU")?.cogsMinor).toBe(22000n);
  });

  it("a backdated save adds a version from that date without touching the current cost", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason ?? "PostgreSQL unreachable");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Backdate store");
    const sku = "SYN-HIST-SKU";
    const cogsOf = async (orderUuid: string) =>
      (await financeOf(account.id, orderUuid)).skuCosts.get(sku)?.cogsMinor;
    const march = await saveOrder(
      db,
      account.id,
      makeOrder("408-BACK-0000001", "2026-03-01T00:00:00Z"),
    );
    const june = await saveOrder(
      db,
      account.id,
      makeOrder("408-BACK-0000002", "2026-06-01T00:00:00Z"),
    );
    const sept = await saveOrder(
      db,
      account.id,
      makeOrder("408-BACK-0000003", "2026-09-01T00:00:00Z"),
    );
    const future = await saveOrder(
      db,
      account.id,
      makeOrder("408-BACK-0000004", "2099-01-01T00:00:00Z"),
    );
    const base = { sellerAccountId: account.id, sku };

    await upsertSkuCost(db, {
      ...base,
      cogsMinor: 10000n,
      packagingMinor: 500n,
      gstRateBp: 1800,
      gstMode: "exclusive",
    });
    const before = await db.select().from(skuCosts);

    // Backdated after the first version: covers June and September, March falls back to it as the first.
    const saveTime = Date.now();
    await upsertSkuCost(db, {
      ...base,
      cogsMinor: 20000n,
      effectiveFrom: new Date("2026-05-01T00:00:00+05:30"),
    });
    // A second backdate in between: September moves to it, June stays.
    await upsertSkuCost(db, {
      ...base,
      cogsMinor: 30000n,
      effectiveFrom: new Date("2026-08-01T00:00:00+05:30"),
    });
    expect(await cogsOf(june.orderId)).toBe(20000n);
    expect(await cogsOf(sept.orderId)).toBe(30000n);
    // The undated version (effective at its save time) still wins after its own date.
    expect(await cogsOf(future.orderId)).toBe(10000n);

    // A date before every version becomes the first version.
    await upsertSkuCost(db, {
      ...base,
      cogsMinor: 5000n,
      effectiveFrom: new Date("2026-02-01T00:00:00+05:30"),
    });
    expect(await cogsOf(march.orderId)).toBe(5000n);

    // The current row is untouched by any backdated save.
    expect(await db.select().from(skuCosts)).toEqual(before);
    expect((await financeOf(account.id, march.orderId)).currentSkuCosts.get(sku)?.cogsMinor).toBe(
      10000n,
    );

    const versions = await db.select().from(skuCostVersions);
    const backdated = versions.find((v) => v.cogsMinor === 20000n);
    // Fields left out come from the version in force, and the entered-at time is the save time.
    expect(backdated).toMatchObject({
      packagingMinor: 500n,
      gstRateBp: 1800,
      gstMode: "exclusive",
    });
    expect(backdated?.createdAt.getTime()).toBeGreaterThanOrEqual(saveTime - 1000);
    expect(backdated?.effectiveFrom.toISOString()).toBe("2026-04-30T18:30:00.000Z");

    await expect(
      upsertSkuCost(db, {
        ...base,
        cogsMinor: 1n,
        effectiveFrom: new Date(Date.now() + 86_400_000),
      }),
    ).rejects.toThrow(SkuCostInputError);
    expect(await db.select().from(skuCostVersions)).toHaveLength(versions.length);

    // Today's date means "from now": it replaces the price saved earlier today, not loses to it.
    const today = new Date(Date.now() + 19_800_000).toISOString().slice(0, 10);
    await upsertSkuCost(db, {
      ...base,
      cogsMinor: 12000n,
      effectiveFrom: new Date(`${today}T00:00:00+05:30`),
    });
    expect(
      (await db.select().from(skuCosts)).find((c) => c.sellerAccountId === account.id)?.cogsMinor,
    ).toBe(12000n);
    expect(await cogsOf(future.orderId)).toBe(12000n);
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
