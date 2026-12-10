import type { Order } from "@amazonxbaj/shared";
import { ORDER_FIXTURES } from "@amazonxbaj/shared/testing";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  acquireLease,
  ensureSellerAccount,
  getDashboardSummary,
  getOrderCostTreatment,
  getOrderDetail,
  getOrderRawPayload,
  getOrderFinanceDetail,
  getOrderSummaryCounts,
  InvalidOrderCursorError,
  listFinanceOrders,
  listOrderChannels,
  listOrderMarketplaces,
  listOrderPrograms,
  listOrders,
  listOrdersSyncStatus,
  listSellerAccounts,
  listSkuCatalog,
  markSyncFailure,
  markSyncSuccess,
  orders,
  saveFinTransactions,
  saveOrder,
  saveOrderReturns,
  saveRawPayload,
  setOrderCostTreatment,
  upsertSkuCost,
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

    const list = await listOrders(db, { sellerAccountId: account.id, limit: 10 });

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

    const list = await listOrders(db, { sellerAccountId: account.id, limit: 1 });

    expect(list.total).toBe(2);
    expect(list.rows).toHaveLength(1);
    await expect(listOrders(db, { sellerAccountId: account.id, limit: 0 })).rejects.toThrow(
      /limit/,
    );
  });

  it("returns an order with items, proceeds lines and packages, or null when unknown", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "My store");
    const saved = await saveOrder(db, account.id, WITH_TOTAL);

    const detail = await getOrderDetail(db, saved.orderId, account.id);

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

    expect(await getOrderDetail(db, "00000000-0000-4000-8000-000000000000", account.id)).toBeNull();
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

describe("listOrders filters, sorting and paging (synthetic ORDER_FIXTURES)", () => {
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

  async function seeded() {
    if (!testDb) throw new Error("test database not created");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Fixture store");
    for (const order of ORDER_FIXTURES) await saveOrder(db, account.id, order);
    return { db, account };
  }

  const fixtureIds = (predicate: (order: Order) => boolean) =>
    ORDER_FIXTURES.filter(predicate)
      .map((order) => order.orderId)
      .sort();

  it("filters by status, fulfillment channel and marketplace", async () => {
    const { db, account } = await seeded();
    // The filter uses the displayed status: merchant orders whose every package is DELIVERED
    // show as DELIVERED, not SHIPPED.
    const allDelivered = (o: Order) =>
      o.fulfillment?.fulfilledBy === "MERCHANT" &&
      (o.packages ?? []).length > 0 &&
      (o.packages ?? []).every((p) => p.packageStatus?.status === "DELIVERED");
    const shipped = await listOrders(db, {
      sellerAccountId: account.id,
      limit: 100,
      status: "SHIPPED",
    });
    expect(shipped.rows.map((r) => r.amazonOrderId).sort()).toEqual(
      fixtureIds((o) => o.fulfillment?.fulfillmentStatus === "SHIPPED" && !allDelivered(o)),
    );
    const delivered = await listOrders(db, {
      sellerAccountId: account.id,
      limit: 100,
      status: "DELIVERED",
    });
    expect(delivered.rows.map((r) => r.amazonOrderId).sort()).toEqual(fixtureIds(allDelivered));
    expect(shipped.total).toBe(shipped.rows.length);

    const amazon = await listOrders(db, {
      sellerAccountId: account.id,
      limit: 100,
      fulfilledBy: "AMAZON",
    });
    expect(amazon.rows.map((r) => r.amazonOrderId).sort()).toEqual(
      fixtureIds((o) => o.fulfillment?.fulfilledBy === "AMAZON"),
    );

    expect(
      (
        await listOrders(db, {
          sellerAccountId: account.id,
          limit: 100,
          marketplaceId: "A21TJRUUN4KGV",
        })
      ).total,
    ).toBe(12);
    expect(
      (await listOrders(db, { sellerAccountId: account.id, limit: 100, marketplaceId: "OTHER" }))
        .total,
    ).toBe(0);
    expect(await listOrderMarketplaces(db, account.id)).toEqual(["A21TJRUUN4KGV"]);
  });

  it("applies the created-time window as [createdFrom, createdBefore)", async () => {
    const { db, account } = await seeded();
    const from = new Date("2026-11-22T00:00:00.000Z");
    const before = new Date("2026-11-24T00:00:00.000Z");
    const window = await listOrders(db, {
      sellerAccountId: account.id,
      limit: 100,
      createdFrom: from,
      createdBefore: before,
    });
    expect(window.rows.map((r) => r.amazonOrderId).sort()).toEqual(
      fixtureIds((o) => {
        const created = Date.parse(o.createdTime);
        return created >= from.getTime() && created < before.getTime();
      }),
    );
    expect(window.total).toBeGreaterThan(0);
  });

  it("searches order IDs, SKUs and ASINs case-insensitively and treats % and _ literally", async () => {
    const { db, account } = await seeded();
    const byOrderId = await listOrders(db, {
      sellerAccountId: account.id,
      limit: 100,
      search: "1000012",
    });
    expect(byOrderId.rows.map((r) => r.amazonOrderId)).toEqual(["408-1000012-1212121"]);

    const firstItem = ORDER_FIXTURES[0]?.orderItems[0]?.product;
    const bySku = await listOrders(db, {
      sellerAccountId: account.id,
      limit: 100,
      search: firstItem?.sellerSku?.toLowerCase(),
    });
    expect(bySku.rows.map((r) => r.amazonOrderId)).toContain(ORDER_FIXTURES[0]?.orderId);
    const byAsin = await listOrders(db, {
      sellerAccountId: account.id,
      limit: 100,
      search: firstItem?.asin,
    });
    expect(byAsin.rows.map((r) => r.amazonOrderId)).toContain(ORDER_FIXTURES[0]?.orderId);

    expect(
      (await listOrders(db, { sellerAccountId: account.id, limit: 100, search: "%" })).total,
    ).toBe(0);
    expect(
      (await listOrders(db, { sellerAccountId: account.id, limit: 100, search: "408_" })).total,
    ).toBe(0);
  });

  it("sorts by the chosen column with nulls last, and pages with limit and offset", async () => {
    const { db, account } = await seeded();
    const ascending = await listOrders(db, {
      sellerAccountId: account.id,
      limit: 100,
      sort: "amazonOrderId",
      direction: "asc",
    });
    const ids = ascending.rows.map((r) => r.amazonOrderId);
    expect(ids).toEqual([...ids].sort());

    const byUpdated = await listOrders(db, {
      sellerAccountId: account.id,
      limit: 100,
      sort: "lastUpdatedTime",
      direction: "desc",
    });
    const updated = byUpdated.rows.map((r) => r.lastUpdatedTime.getTime());
    expect(updated).toEqual([...updated].sort((a, b) => b - a));

    const pageOne = await listOrders(db, {
      sellerAccountId: account.id,
      limit: 5,
      offset: 0,
      sort: "amazonOrderId",
      direction: "asc",
    });
    const pageThree = await listOrders(db, {
      sellerAccountId: account.id,
      limit: 5,
      offset: 10,
      sort: "amazonOrderId",
      direction: "asc",
    });
    expect(pageOne.rows.map((r) => r.amazonOrderId)).toEqual(ids.slice(0, 5));
    expect(pageThree.rows.map((r) => r.amazonOrderId)).toEqual(ids.slice(10));
    expect(pageThree.total).toBe(12);
    await expect(
      listOrders(db, { sellerAccountId: account.id, limit: 5, offset: -1 }),
    ).rejects.toThrow(/offset/);
  });

  it("returns units, programs and tracking numbers per order", async () => {
    const { db, account } = await seeded();
    const { rows } = await listOrders(db, { sellerAccountId: account.id, limit: 100 });
    for (const fixture of ORDER_FIXTURES) {
      const row = rows.find((r) => r.amazonOrderId === fixture.orderId);
      const units = fixture.orderItems.reduce((sum, item) => sum + (item.quantityOrdered ?? 0), 0);
      expect(row?.unitsOrdered).toBe(units);
      expect(row?.programs ?? []).toEqual(fixture.programs ?? []);
      const tracking = (fixture.packages ?? []).flatMap((p) =>
        p.trackingNumber ? [p.trackingNumber] : [],
      );
      expect([...(row?.trackingNumbers ?? [])].sort()).toEqual(tracking.sort());
    }
  });

  it("getOrderDetail returns the latest raw payload for the order, or null, including reverted payloads", async () => {
    const { db, account } = await seeded();
    const fixture = ORDER_FIXTURES[1];
    if (!fixture) throw new Error("missing fixture");
    const { rows } = await listOrders(db, {
      sellerAccountId: account.id,
      limit: 100,
      search: fixture.orderId,
    });
    const orderId = rows[0]?.id ?? "";

    expect((await getOrderDetail(db, orderId, account.id))?.rawPayloadFetchedAt).toBeNull();
    expect(await getOrderRawPayload(db, orderId, account.id)).toBeNull();
    const versionA: Order = { ...structuredClone(fixture), programs: ["PRIME"] };
    const versionB: Order = { ...structuredClone(fixture), programs: ["AMAZON_BUSINESS"] };

    // Reverted payload flow: A -> B -> A must return A as latest, and ignore non-order sources.
    await saveRawPayload(db, {
      sellerAccountId: account.id,
      source: "orders_v2026_01_01",
      externalId: fixture.orderId,
      payload: versionA,
      fetchedAt: new Date("2026-11-27T10:00:00.000Z"),
    });
    await saveRawPayload(db, {
      sellerAccountId: account.id,
      source: "orders_v2026_01_01",
      externalId: fixture.orderId,
      payload: versionB,
      fetchedAt: new Date("2026-11-27T11:00:00.000Z"),
    });
    await saveRawPayload(db, {
      sellerAccountId: account.id,
      source: "orders_v2026_01_01",
      externalId: fixture.orderId,
      payload: versionA,
      fetchedAt: new Date("2026-11-27T12:00:00.000Z"),
    });
    await saveRawPayload(db, {
      sellerAccountId: account.id,
      source: "finances_v2024_06_19",
      externalId: fixture.orderId,
      payload: { transactionType: "Order" },
      fetchedAt: new Date("2026-11-27T13:00:00.000Z"),
    });

    const detail = await getOrderDetail(db, orderId, account.id);
    expect(detail?.rawPayloadFetchedAt).toEqual(new Date("2026-11-27T12:00:00.000Z"));
    const raw = await getOrderRawPayload(db, orderId, account.id);
    expect(raw?.payload).toMatchObject({
      orderId: fixture.orderId,
      programs: ["PRIME"],
    });
    expect(raw?.fetchedAt).toEqual(new Date("2026-11-27T12:00:00.000Z"));
  });

  it("isolates orders, marketplaces, order details, sync status, dashboard, finance, and SKU catalog per seller account", async () => {
    if (!testDb) throw new Error("test database not created");
    const { db } = testDb;
    const storeA = await ensureSellerAccount(db, "Store A");
    const storeB = await ensureSellerAccount(db, "Store B");
    expect((await listSellerAccounts(db)).map((a) => a.id)).toEqual([storeA.id, storeB.id]);

    const orderA = structuredClone(WITH_TOTAL);
    const orderB: Order = {
      ...structuredClone(WITHOUT_TOTAL),
      orderId: "408-9999999-9999999",
      salesChannel: { marketplaceId: "A1F83G8C2ARO7P", marketplaceName: "Amazon.co.uk" },
      fulfillment: { fulfillmentStatus: "UNSHIPPED", fulfilledBy: "MERCHANT" },
      orderItems: [
        { orderItemId: "item-b-only", quantityOrdered: 1, product: { sellerSku: "SKU-ONLY-B" } },
      ],
    };

    const savedA = await saveOrder(db, storeA.id, orderA);
    const savedB = await saveOrder(db, storeB.id, orderB);
    await saveRawPayload(db, {
      sellerAccountId: storeB.id,
      source: "orders_v2026_01_01",
      externalId: orderB.orderId,
      payload: orderB,
    });

    const listA = await listOrders(db, { limit: 50, sellerAccountId: storeA.id });
    expect(listA.total).toBe(1);
    expect(listA.rows.map((r) => r.amazonOrderId)).toEqual([orderA.orderId]);

    expect(await listOrderMarketplaces(db, storeA.id)).toEqual(["A21TJRUUN4KGV"]);
    expect(await listOrderMarketplaces(db, storeB.id)).toEqual(["A1F83G8C2ARO7P"]);

    expect((await getOrderDetail(db, savedA.orderId, storeA.id))?.amazonOrderId).toBe(
      orderA.orderId,
    );
    expect(await getOrderDetail(db, savedB.orderId, storeA.id)).toBeNull();
    expect(
      (await getOrderDetail(db, savedB.orderId, storeB.id))?.rawPayloadFetchedAt,
    ).not.toBeNull();
    expect(await getOrderRawPayload(db, savedB.orderId, storeB.id)).not.toBeNull();
    expect(await getOrderRawPayload(db, savedB.orderId, storeA.id)).toBeNull();

    expect((await listOrdersSyncStatus(db, storeA.id)).map((s) => s.sellerAccountId)).toEqual([
      storeA.id,
    ]);

    const summaryA = await getDashboardSummary(db, new Date("2026-11-23T00:00:00Z"), 10, storeA.id);
    expect(summaryA.toShipCount).toBe(0);
    const summaryB = await getDashboardSummary(db, new Date("2026-11-23T00:00:00Z"), 10, storeB.id);
    expect(summaryB.toShipCount).toBe(1);

    const financeA = await listFinanceOrders(db, { limit: 50, sellerAccountId: storeA.id });
    expect(financeA.rows.map((r) => r.amazonOrderId)).toEqual([orderA.orderId]);

    const catalogA = await listSkuCatalog(db, storeA.id);
    expect(catalogA.rows.map((r) => r.sku)).toEqual(["SKU-B"]);
  });

  it("persists orders.display_status on save and keeps it updated on package updates", async () => {
    if (!testDb) throw new Error("test database not created");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");

    const base: Order = {
      orderId: "408-8880001-0000001",
      createdTime: "2026-11-20T08:00:00.000Z",
      lastUpdatedTime: "2026-11-20T09:00:00.000Z",
      salesChannel: SALES_CHANNEL,
      fulfillment: { fulfillmentStatus: "SHIPPED", fulfilledBy: "MERCHANT" },
      orderItems: [{ orderItemId: "item-1", quantityOrdered: 1, product: { sellerSku: "SKU-1" } }],
      packages: [
        { packageReferenceId: "pkg-1", packageStatus: { status: "DELIVERED" } },
        { packageReferenceId: "pkg-2", packageStatus: { status: "IN_TRANSIT" } },
      ],
    };

    const first = await saveOrder(db, account.id, base);
    const [row1] = await db
      .select({ displayStatus: orders.displayStatus })
      .from(orders)
      .where(eq(orders.id, first.orderId));
    expect(row1?.displayStatus).toBe("SHIPPED");

    // Delivering/removing pkg-2 transitions persisted display_status to DELIVERED.
    await saveOrder(db, account.id, {
      ...base,
      lastUpdatedTime: "2026-11-20T10:00:00.000Z",
      packages: [{ packageReferenceId: "pkg-1", packageStatus: { status: "DELIVERED" } }],
    });
    const [row2] = await db
      .select({ displayStatus: orders.displayStatus })
      .from(orders)
      .where(eq(orders.id, first.orderId));
    expect(row2?.displayStatus).toBe("DELIVERED");
    expect(
      (await listOrders(db, { sellerAccountId: account.id, limit: 10, status: "DELIVERED" })).total,
    ).toBe(1);
    expect(
      (await listOrders(db, { sellerAccountId: account.id, limit: 10, status: "SHIPPED" })).total,
    ).toBe(0);
  });

  it("supports forward and backward keyset pagination across nullable and non-null sorts", async () => {
    const { db, account } = await seeded();

    for (const [sort, direction] of [
      ["amazonOrderId", "asc"],
      ["createdTime", "desc"],
      ["grandTotal", "desc"],
      ["grandTotal", "asc"],
    ] as const) {
      const full = await listOrders(db, {
        sellerAccountId: account.id,
        limit: 100,
        sort,
        direction,
      });
      const expectedIds = full.rows.map((r) => r.amazonOrderId);

      // Walk forward in pages of 5 using `after` cursors.
      const p1 = await listOrders(db, { sellerAccountId: account.id, limit: 5, sort, direction });
      expect(p1.prevCursor).toBeNull();
      expect(p1.nextCursor).not.toBeNull();
      const p2 = await listOrders(db, {
        sellerAccountId: account.id,
        limit: 5,
        sort,
        direction,
        after: p1.nextCursor ?? undefined,
      });
      expect(p2.prevCursor).not.toBeNull();
      expect(p2.nextCursor).not.toBeNull();
      const p3 = await listOrders(db, {
        sellerAccountId: account.id,
        limit: 5,
        sort,
        direction,
        after: p2.nextCursor ?? undefined,
      });
      expect(p3.prevCursor).not.toBeNull();
      expect(p3.nextCursor).toBeNull();

      expect([...p1.rows, ...p2.rows, ...p3.rows].map((r) => r.amazonOrderId)).toEqual(expectedIds);
      expect(p3.total).toBe(expectedIds.length);

      // Walk backwards from p3 -> p2 -> p1 using `before` cursors.
      const backTo2 = await listOrders(db, {
        sellerAccountId: account.id,
        limit: 5,
        sort,
        direction,
        before: p3.prevCursor ?? undefined,
      });
      expect(backTo2.rows.map((r) => r.amazonOrderId)).toEqual(p2.rows.map((r) => r.amazonOrderId));
      expect(backTo2.prevCursor).not.toBeNull();
      expect(backTo2.nextCursor).not.toBeNull();

      const backTo1 = await listOrders(db, {
        sellerAccountId: account.id,
        limit: 5,
        sort,
        direction,
        before: backTo2.prevCursor ?? undefined,
      });
      expect(backTo1.rows.map((r) => r.amazonOrderId)).toEqual(p1.rows.map((r) => r.amazonOrderId));
      expect(backTo1.prevCursor).toBeNull();
    }

    const first = await listOrders(db, {
      sellerAccountId: account.id,
      limit: 5,
      sort: "createdTime",
      direction: "desc",
    });
    await expect(
      listOrders(db, {
        sellerAccountId: account.id,
        limit: 5,
        sort: "amazonOrderId",
        direction: "asc",
        after: first.nextCursor ?? undefined,
      }),
    ).rejects.toBeInstanceOf(InvalidOrderCursorError);
    await expect(
      listOrders(db, { sellerAccountId: account.id, limit: 5, after: "not-a-valid-cursor" }),
    ).rejects.toBeInstanceOf(InvalidOrderCursorError);
    await expect(
      listOrders(db, {
        sellerAccountId: account.id,
        limit: 5,
        after: first.nextCursor ?? undefined,
        before: first.nextCursor ?? undefined,
      }),
    ).rejects.toBeInstanceOf(InvalidOrderCursorError);
  });

  it("isolates orders, returns, SKU costs, cost treatments, and finances across accounts sharing orderIds and SKUs", async () => {
    if (!testDb) throw new Error("test database not created");
    const { db } = testDb;
    const storeA = await ensureSellerAccount(db, "Isolated A");
    const storeB = await ensureSellerAccount(db, "Isolated B");

    const sharedOrderId = "408-SHARED-7777777";
    const sharedSku = "SHARED-SKU-1";
    const orderTemplate: Order = {
      orderId: sharedOrderId,
      createdTime: "2026-11-22T08:00:00.000Z",
      lastUpdatedTime: "2026-11-22T09:00:00.000Z",
      salesChannel: SALES_CHANNEL,
      fulfillment: { fulfillmentStatus: "SHIPPED", fulfilledBy: "MERCHANT" },
      proceeds: { grandTotal: { amount: "500.00", currencyCode: "INR" } },
      orderItems: [
        {
          orderItemId: "item-shared-1",
          quantityOrdered: 1,
          product: { asin: "B0SHARED01", sellerSku: sharedSku },
        },
      ],
      packages: [{ packageReferenceId: "pkg-shared-1", packageStatus: { status: "DELIVERED" } }],
    };

    const savedA = await saveOrder(db, storeA.id, orderTemplate);
    const savedB = await saveOrder(db, storeB.id, orderTemplate);

    await saveOrderReturns(db, storeA.id, [
      {
        fulfillmentType: "MFN",
        amazonOrderId: sharedOrderId,
        sku: sharedSku,
        asin: "B0SHARED01",
        returnEventId: "ret-shared-1",
        returnDate: new Date("2026-11-23T00:00:00.000Z"),
        quantity: 1,
        reason: "CR-DAMAGED",
        status: "Approved",
        resolution: "StandardRefund",
        rmaId: "RMA-A",
        refundAmountMinor: 50000n,
        currency: "INR",
        reportType: "GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE",
      },
    ]);
    await setOrderCostTreatment(db, storeA.id, sharedOrderId, "lost");
    await upsertSkuCost(db, { sellerAccountId: storeA.id, sku: sharedSku, cogsMinor: 12000n });
    await saveFinTransactions(db, storeA.id, [
      {
        transactionId: "TX-SHARED-STORE-A",
        transactionType: "Order",
        transactionStatus: "RELEASED",
        postedDate: "2026-11-23T10:00:00.000Z",
        totalAmount: { currencyCode: "INR", currencyAmount: 500 },
        relatedIdentifiers: [
          { relatedIdentifierName: "ORDER_ID", relatedIdentifierValue: sharedOrderId },
        ],
      },
    ]);

    const listA = await listOrders(db, { limit: 10, sellerAccountId: storeA.id });
    const listB = await listOrders(db, { limit: 10, sellerAccountId: storeB.id });
    expect(listA.rows[0]?.displayStatus).toBe("RETURNED");
    expect(listB.rows[0]?.displayStatus).toBe("DELIVERED");

    expect(await getOrderCostTreatment(db, storeA.id, sharedOrderId)).toBe("lost");
    expect(await getOrderCostTreatment(db, storeB.id, sharedOrderId)).toBeNull();

    const catalogA = await listSkuCatalog(db, storeA.id);
    const catalogB = await listSkuCatalog(db, storeB.id);
    expect(catalogA.rows[0]?.cogsMinor).toBe(12000n);
    expect(catalogB.rows[0]?.cogsMinor).toBeNull();

    const detailA = await getOrderDetail(db, savedA.orderId, storeA.id);
    const detailB = await getOrderDetail(db, savedB.orderId, storeB.id);
    expect(detailA?.returns).toHaveLength(1);
    expect(detailB?.returns).toHaveLength(0);

    const financeDetailA = await getOrderFinanceDetail(
      db,
      storeA.id,
      sharedOrderId,
      [{ sku: sharedSku, asin: null, quantityOrdered: 1 }],
      "SHIPPED",
    );
    const financeDetailB = await getOrderFinanceDetail(
      db,
      storeB.id,
      sharedOrderId,
      [{ sku: sharedSku, asin: null, quantityOrdered: 1 }],
      "SHIPPED",
    );
    expect(financeDetailA.transactions).toHaveLength(1);
    expect(financeDetailB.transactions).toHaveLength(0);
    // Store A's return comes only from the returns report (no Refund transaction).
    expect(financeDetailA.profit.isReturned).toBe(true);
    expect(financeDetailA.profit.returnTreatment).toBe("lost");
    expect(financeDetailB.profit.isReturned).toBe(false);
    expect(financeDetailB.profit.returnTreatment).toBeNull();
  });

  it("computes operational summary counts across the complete dataset and filters needs_attention", async () => {
    if (!testDb) throw new Error("test database not created");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const now = new Date("2026-11-25T10:00:00.000Z");

    // 1. Unshipped, late-risk (shipByLatest <= now + 24h) -> unshipped + needsAttention
    await saveOrder(db, account.id, {
      orderId: "408-9000001-0000001",
      createdTime: "2026-11-24T08:00:00.000Z",
      lastUpdatedTime: "2026-11-24T09:00:00.000Z",
      salesChannel: SALES_CHANNEL,
      fulfillment: {
        fulfillmentStatus: "UNSHIPPED",
        fulfilledBy: "MERCHANT",
        shipByWindow: { latestDateTime: "2026-11-25T18:00:00.000Z" },
      },
      orderItems: [],
    });

    // 2. Unshipped, NOT late-risk (shipByLatest > now + 24h) -> unshipped only
    await saveOrder(db, account.id, {
      orderId: "408-9000002-0000002",
      createdTime: "2026-11-24T08:00:00.000Z",
      lastUpdatedTime: "2026-11-24T09:00:00.000Z",
      salesChannel: SALES_CHANNEL,
      fulfillment: {
        fulfillmentStatus: "UNSHIPPED",
        fulfilledBy: "MERCHANT",
        shipByWindow: { latestDateTime: "2026-11-28T18:00:00.000Z" },
      },
      orderItems: [],
    });

    // 3. Shipped with undeliverable package -> shipped + needsAttention
    await saveOrder(db, account.id, {
      orderId: "408-9000003-0000003",
      createdTime: "2026-11-23T08:00:00.000Z",
      lastUpdatedTime: "2026-11-23T09:00:00.000Z",
      salesChannel: SALES_CHANNEL,
      fulfillment: { fulfillmentStatus: "SHIPPED", fulfilledBy: "MERCHANT" },
      orderItems: [],
      packages: [{ packageReferenceId: "pkg-undeliv", packageStatus: { status: "UNDELIVERABLE" } }],
    });

    // 4. Cancelled -> cancelled only
    await saveOrder(db, account.id, {
      orderId: "408-9000004-0000004",
      createdTime: "2026-11-22T08:00:00.000Z",
      lastUpdatedTime: "2026-11-22T09:00:00.000Z",
      salesChannel: SALES_CHANNEL,
      fulfillment: { fulfillmentStatus: "CANCELLED", fulfilledBy: "AMAZON" },
      orderItems: [],
    });

    const counts = await getOrderSummaryCounts(db, { sellerAccountId: account.id }, now);
    expect(counts).toEqual({
      all: 4,
      unshipped: 2,
      shipped: 1,
      cancelled: 1,
      needsAttention: 2,
    });

    const attentionList = await listOrders(db, {
      sellerAccountId: account.id,
      attention: "needs_attention",
      now,
      limit: 50,
    });
    expect(attentionList.total).toBe(2);
    expect(attentionList.rows.map((r) => r.amazonOrderId).sort()).toEqual([
      "408-9000001-0000001",
      "408-9000003-0000003",
    ]);
  });

  it("searches by product title and tracking number, and filters/lists actual channels and programs", async () => {
    if (!testDb) throw new Error("test database not created");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");

    await saveOrder(db, account.id, {
      orderId: "408-8000001-0000001",
      createdTime: "2026-11-24T08:00:00.000Z",
      lastUpdatedTime: "2026-11-24T09:00:00.000Z",
      salesChannel: SALES_CHANNEL,
      fulfillment: { fulfillmentStatus: "SHIPPED", fulfilledBy: "MERCHANT" },
      programs: ["AMAZON_EASY_SHIP"],
      orderItems: [
        {
          orderItemId: "item-title-1",
          quantityOrdered: 1,
          product: { sellerSku: "SKU-COTTON", title: "Cotton Anarkali Kurti" },
        },
      ],
      packages: [{ packageReferenceId: "pkg-trk-1", trackingNumber: "TRK987654321" }],
    });

    await saveOrder(db, account.id, {
      orderId: "408-8000002-0000002",
      createdTime: "2026-11-24T08:00:00.000Z",
      lastUpdatedTime: "2026-11-24T09:00:00.000Z",
      salesChannel: SALES_CHANNEL,
      fulfillment: { fulfillmentStatus: "SHIPPED", fulfilledBy: "AMAZON" },
      programs: ["PRIME"],
      orderItems: [
        {
          orderItemId: "item-title-2",
          quantityOrdered: 1,
          product: { sellerSku: "SKU-DENIM", title: "Denim Jacket" },
        },
      ],
    });

    const byTitle = await listOrders(db, {
      sellerAccountId: account.id,
      search: "anarkali",
      limit: 50,
    });
    expect(byTitle.rows.map((r) => r.amazonOrderId)).toEqual(["408-8000001-0000001"]);

    const byTracking = await listOrders(db, {
      sellerAccountId: account.id,
      search: "987654",
      limit: 50,
    });
    expect(byTracking.rows.map((r) => r.amazonOrderId)).toEqual(["408-8000001-0000001"]);

    const byProgram = await listOrders(db, {
      sellerAccountId: account.id,
      program: "PRIME",
      limit: 50,
    });
    expect(byProgram.rows.map((r) => r.amazonOrderId)).toEqual(["408-8000002-0000002"]);

    expect(await listOrderChannels(db, account.id)).toEqual(["AMAZON", "MERCHANT"]);
    expect(await listOrderPrograms(db, account.id)).toEqual(["AMAZON_EASY_SHIP", "PRIME"]);
  });
});
