import type { Order } from "@amazonxbaj/shared";
import { and, count, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  orderItems,
  orderPackages,
  orderProceedsLines,
  orders,
  pruneSupersededRawPayloads,
  rawPayloads,
  redactPii,
  saveOrder,
  saveRawPayload,
  sellerAccounts,
  syncState,
  toMinorUnits,
} from "../index.ts";
import { createTestDatabase, type TestDatabase } from "../testing.ts";

const FIXTURE_ORDERS: Order[] = [
  {
    orderId: "408-0000001-1111111",
    orderAliases: [{ aliasId: "SELLER-REF-001", aliasType: "SELLER_ORDER_ID" }],
    createdTime: "2026-11-20T08:00:00.000Z",
    lastUpdatedTime: "2026-11-20T09:00:00.000Z",
    salesChannel: {
      channelName: "Amazon.in",
      marketplaceId: "A21TJRUUN4KGV",
      marketplaceName: "Amazon.in",
    },
    fulfillment: {
      fulfillmentStatus: "UNSHIPPED",
      fulfilledBy: "MERCHANT",
      fulfillmentServiceLevel: "Standard",
      shipByWindow: { latestDateTime: "2026-11-22T18:29:59.000Z" },
      deliverByWindow: { latestDateTime: "2026-11-26T18:29:59.000Z" },
    },
    programs: ["AMAZON_EASY_SHIP"],
    proceeds: {
      grandTotal: { amount: "944.00", currencyCode: "INR" },
      breakdowns: [
        { type: "ITEM", monetaryAmount: { amount: "800.00", currencyCode: "INR" } },
        { type: "TAX", subtype: "GST", monetaryAmount: { amount: "144.00", currencyCode: "INR" } },
      ],
    },
    orderItems: [
      {
        orderItemId: "item-1",
        quantityOrdered: 1,
        product: {
          asin: "B0FIXTURE01",
          title: "Cotton Kurti - Blue (M)",
          sellerSku: "KURTI-BL-M",
          price: { unitPrice: { amount: "800.00", currencyCode: "INR" } },
        },
        fulfillment: {
          quantityFulfilled: 0,
          quantityUnfulfilled: 1,
        },
        proceeds: {
          proceedsTotal: { amount: "944.00", currencyCode: "INR" },
          breakdowns: [
            { type: "ITEM", monetaryAmount: { amount: "800.00", currencyCode: "INR" } },
            {
              type: "TAX",
              subtype: "IGST",
              monetaryAmount: { amount: "144.00", currencyCode: "INR" },
            },
          ],
        },
        programs: ["AMAZON_EASY_SHIP"],
      },
    ],
  },
  {
    orderId: "408-0000002-2222222",
    orderAliases: [{ aliasId: "SELLER-REF-002", aliasType: "SELLER_ORDER_ID" }],
    createdTime: "2026-11-21T10:00:00.000Z",
    lastUpdatedTime: "2026-11-22T12:00:00.000Z",
    salesChannel: {
      channelName: "Amazon.in",
      marketplaceId: "A21TJRUUN4KGV",
      marketplaceName: "Amazon.in",
    },
    fulfillment: {
      fulfillmentStatus: "SHIPPED",
      fulfilledBy: "AMAZON",
      fulfillmentServiceLevel: "Expedited",
      shipByWindow: { latestDateTime: "2026-11-22T18:29:59.000Z" },
      deliverByWindow: { latestDateTime: "2026-11-25T18:29:59.000Z" },
    },
    programs: ["PRIME"],
    proceeds: {
      grandTotal: { amount: "2499.00", currencyCode: "INR" },
    },
    orderItems: [
      {
        orderItemId: "item-2",
        quantityOrdered: 1,
        product: {
          asin: "B0FIXTURE02",
          title: "Banarasi Silk Saree",
          sellerSku: "SAREE-SLK-01",
          price: { unitPrice: { amount: "2499.00", currencyCode: "INR" } },
        },
        fulfillment: {
          quantityFulfilled: 1,
          quantityUnfulfilled: 0,
        },
        proceeds: {
          proceedsTotal: { amount: "2499.00", currencyCode: "INR" },
        },
        programs: ["SUBSCRIBE_AND_SAVE"],
      },
    ],
    packages: [
      {
        packageReferenceId: "pkg-2",
        carrier: "ATS",
        trackingNumber: "ATSIN999999",
        shippingService: "FBA Prime",
        createdTime: "2026-11-21T14:00:00.000Z",
        shipTime: "2026-11-21T16:00:00.000Z",
        packageStatus: {
          status: "IN_TRANSIT",
          detailedStatus: "In transit to destination hub",
        },
      },
    ],
  },
  {
    orderId: "408-0000003-3333333",
    createdTime: "2026-11-22T06:00:00.000Z",
    lastUpdatedTime: "2026-11-22T07:00:00.000Z",
    salesChannel: {
      channelName: "Amazon.in",
      marketplaceId: "A21TJRUUN4KGV",
      marketplaceName: "Amazon.in",
    },
    fulfillment: {
      fulfillmentStatus: "CANCELLED",
      fulfilledBy: "MERCHANT",
    },
    proceeds: {
      grandTotal: { amount: "0.00", currencyCode: "INR" },
    },
    orderItems: [
      {
        orderItemId: "item-3",
        quantityOrdered: 1,
        product: {
          asin: "B0FIXTURE03",
          title: "Cotton Dupatta",
          sellerSku: "DUPATTA-YL-OS",
          price: { unitPrice: { amount: "499.00", currencyCode: "INR" } },
        },
        proceeds: {
          proceedsTotal: { amount: "0.00", currencyCode: "INR" },
        },
      },
    ],
  },
];

let testDb: TestDatabase | null = null;
let skipReason: string | null = null;
let sellerAccountId = "";

beforeAll(async () => {
  try {
    testDb = await createTestDatabase();
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message : String(error);
    skipReason = `PostgreSQL unreachable (${reason}); skipping @amazonxbaj/db database tests`;
    console.warn(skipReason);
    return;
  }

  const [account] = await testDb.db
    .insert(sellerAccounts)
    .values({
      name: "Test Seller IN",
      marketplaceId: "A21TJRUUN4KGV",
    })
    .returning({ id: sellerAccounts.id });

  if (!account) {
    throw new Error("Failed to seed test seller_account");
  }
  sellerAccountId = account.id;
});

afterAll(async () => {
  await testDb?.drop();
});

describe("money.toMinorUnits", () => {
  it("converts valid INR amounts and rejects NaN, Infinity, and excess decimals", () => {
    expect(toMinorUnits("154.99", "INR")).toBe(15499n);
    expect(toMinorUnits(39.2, "INR")).toBe(3920n);
    expect(toMinorUnits("0.1", "INR")).toBe(10n);
    expect(toMinorUnits("100", "JPY")).toBe(100n);

    expect(() => toMinorUnits(Number.NaN, "INR")).toThrow();
    expect(() => toMinorUnits(Number.POSITIVE_INFINITY, "INR")).toThrow();
    expect(() => toMinorUnits("10.123", "INR")).toThrow();
    expect(() => toMinorUnits("", "INR")).toThrow();
    expect(() => toMinorUnits("10.00", "XYZ")).toThrow();
  });
});

describe("redactPii", () => {
  it("removes buyer and recipient keys at any depth without mutating input", () => {
    const input = {
      orderId: "408-123",
      buyer: { email: "secret@example.com", name: "Private Name" },
      recipient: { phone: "9999999999", address: "Private Address" },
      nested: {
        items: [{ sku: "SKU-1", buyer: { id: "hidden" }, recipient: { city: "hidden" } }],
      },
    };

    const sanitized = redactPii(input);

    expect("buyer" in sanitized).toBe(false);
    expect("recipient" in sanitized).toBe(false);
    const nestedItem = sanitized.nested.items[0] as Record<string, unknown>;
    expect(nestedItem.sku).toBe("SKU-1");
    expect("buyer" in nestedItem).toBe(false);
    expect("recipient" in nestedItem).toBe(false);
    expect(input.buyer.email).toBe("secret@example.com");
  });
});

describe("PostgreSQL schema, migrations, and idempotent order persistence", () => {
  it("applies migrations cleanly to an empty database with all 10 tables", async (ctx) => {
    if (!testDb) {
      ctx.skip(skipReason ?? "PostgreSQL unreachable");
      return;
    }

    const result = await testDb.pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`,
    );

    const tableNames = result.rows.map((row) => row.table_name);
    expect(tableNames).toEqual(
      expect.arrayContaining([
        "seller_accounts",
        "sync_state",
        "raw_payloads",
        "orders",
        "order_items",
        "order_proceeds_lines",
        "order_packages",
        "fin_transactions",
        "fin_breakdown_lines",
        "tax_lines",
      ]),
    );

    // Ensure no buyer or recipient table or column exists
    const piiColumns = await testDb.pool.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name ~* '(buyer|recipient)'`,
    );
    expect(piiColumns.rows).toEqual([]);
  });

  it("saves the 3 fixture orders idempotently when run twice", async (ctx) => {
    if (!testDb) {
      ctx.skip(skipReason ?? "PostgreSQL unreachable");
      return;
    }

    const { db } = testDb;

    for (const order of FIXTURE_ORDERS) {
      const first = await saveOrder(db, sellerAccountId, order);
      expect(first.saved).toBe(true);
    }

    for (const order of FIXTURE_ORDERS) {
      const second = await saveOrder(db, sellerAccountId, order);
      expect(second.saved).toBe(true);
    }

    const [orderCount] = await db
      .select({ value: count() })
      .from(orders)
      .where(eq(orders.sellerAccountId, sellerAccountId));
    const [itemCount] = await db
      .select({ value: count() })
      .from(orderItems)
      .where(eq(orderItems.sellerAccountId, sellerAccountId));
    const [proceedsCount] = await db
      .select({ value: count() })
      .from(orderProceedsLines)
      .where(eq(orderProceedsLines.sellerAccountId, sellerAccountId));
    const [packageCount] = await db
      .select({ value: count() })
      .from(orderPackages)
      .where(eq(orderPackages.sellerAccountId, sellerAccountId));

    expect(orderCount?.value).toBe(3);
    expect(itemCount?.value).toBe(3);
    // Order 1 has 2 order-level + 2 item-level proceeds lines (including NULL subtype!)
    expect(proceedsCount?.value).toBe(4);
    expect(packageCount?.value).toBe(1);
  });

  it("stores seller_order_id only from orderAliases with aliasType SELLER_ORDER_ID", async (ctx) => {
    if (!testDb) {
      ctx.skip(skipReason ?? "PostgreSQL unreachable");
      return;
    }

    const { db } = testDb;
    const stored = await db
      .select({ amazonOrderId: orders.amazonOrderId, sellerOrderId: orders.sellerOrderId })
      .from(orders)
      .where(eq(orders.sellerAccountId, sellerAccountId))
      .orderBy(orders.amazonOrderId);

    expect(stored).toEqual([
      { amazonOrderId: "408-0000001-1111111", sellerOrderId: "SELLER-REF-001" },
      { amazonOrderId: "408-0000002-2222222", sellerOrderId: "SELLER-REF-002" },
      { amazonOrderId: "408-0000003-3333333", sellerOrderId: null },
    ]);

    const baseOrder = FIXTURE_ORDERS[2];
    if (!baseOrder) throw new Error("Missing fixture order");
    const otherAliasOnly: Order = {
      ...baseOrder,
      orderId: "408-0000004-4444444",
      orderAliases: [{ aliasId: "OTHER-REF", aliasType: "SOME_OTHER_TYPE" }],
    };
    await saveOrder(db, sellerAccountId, otherAliasOnly);
    const [other] = await db
      .select({ sellerOrderId: orders.sellerOrderId })
      .from(orders)
      .where(
        and(
          eq(orders.sellerAccountId, sellerAccountId),
          eq(orders.amazonOrderId, "408-0000004-4444444"),
        ),
      );
    expect(other?.sellerOrderId).toBeNull();
  });

  it("does not overwrite a newer stored order with an older last_updated_time", async (ctx) => {
    if (!testDb) {
      ctx.skip(skipReason ?? "PostgreSQL unreachable");
      return;
    }

    const { db } = testDb;
    const baseOrder = FIXTURE_ORDERS[0];
    if (!baseOrder) throw new Error("Missing fixture order");

    const newerOrder: Order = {
      ...baseOrder,
      lastUpdatedTime: "2026-11-25T10:00:00.000Z",
      fulfillment: {
        ...baseOrder.fulfillment,
        fulfillmentStatus: "SHIPPED",
      },
    };

    const olderOrder: Order = {
      ...baseOrder,
      lastUpdatedTime: "2026-11-24T10:00:00.000Z",
      fulfillment: {
        ...baseOrder.fulfillment,
        fulfillmentStatus: "UNSHIPPED",
      },
    };

    const newerRes = await saveOrder(db, sellerAccountId, newerOrder);
    expect(newerRes.saved).toBe(true);

    const olderRes = await saveOrder(db, sellerAccountId, olderOrder);
    expect(olderRes.saved).toBe(false);
    expect(olderRes.skippedReason).toBe("older_update");

    const [stored] = await db
      .select({ fulfillmentStatus: orders.fulfillmentStatus })
      .from(orders)
      .where(eq(orders.id, newerRes.orderId));

    expect(stored?.fulfillmentStatus).toBe("SHIPPED");
  });

  it("saves raw payloads with PII stripped and deduplicates identical payloads", async (ctx) => {
    if (!testDb) {
      ctx.skip(skipReason ?? "PostgreSQL unreachable");
      return;
    }

    const { db } = testDb;
    const payload = {
      orderId: "408-raw-1",
      buyer: { email: "pii@example.com" },
      recipient: { phone: "0000000000" },
    };

    const t1 = new Date("2026-11-20T10:00:00.000Z");
    const t2 = new Date("2026-11-20T11:00:00.000Z");

    const first = await saveRawPayload(db, {
      sellerAccountId,
      source: "orders_v2026_01_01",
      externalId: "408-raw-1",
      requestId: "req-1",
      payload,
      fetchedAt: t1,
    });
    const second = await saveRawPayload(db, {
      sellerAccountId,
      source: "orders_v2026_01_01",
      externalId: "408-raw-1",
      requestId: "req-2",
      payload,
      fetchedAt: t2,
    });

    expect(first.inserted).toBe(true);
    expect(second.inserted).toBe(false);
    expect(first.payloadHash).toBe(second.payloadHash);

    const [stored] = await db
      .select({
        payload: rawPayloads.payload,
        fetchedAt: rawPayloads.fetchedAt,
        requestId: rawPayloads.requestId,
      })
      .from(rawPayloads)
      .where(eq(rawPayloads.id, first.id ?? ""));
    expect(stored?.payload).toEqual({ orderId: "408-raw-1" });
    expect(stored?.fetchedAt.toISOString()).toBe(t2.toISOString());
    expect(stored?.requestId).toBe("req-2");
  });

  it("pruneSupersededRawPayloads deletes only old superseded versions and preserves returns reports", async (ctx) => {
    if (!testDb) {
      ctx.skip(skipReason ?? "PostgreSQL unreachable");
      return;
    }
    const { db } = testDb;
    const now = new Date("2026-11-28T00:00:00.000Z");
    const old120d = new Date("2026-07-31T00:00:00.000Z");
    const old100d = new Date("2026-08-20T00:00:00.000Z");
    const recent10d = new Date("2026-11-18T00:00:00.000Z");

    // Order with 3 versions: oldest superseded (>90d) should be pruned; newer old & recent kept.
    await saveRawPayload(db, {
      sellerAccountId,
      source: "orders_v2026_01_01",
      externalId: "408-retain-multi",
      payload: { v: 1 },
      fetchedAt: old120d,
    });
    await saveRawPayload(db, {
      sellerAccountId,
      source: "orders_v2026_01_01",
      externalId: "408-retain-multi",
      payload: { v: 2 },
      fetchedAt: recent10d,
    });

    // Order whose ONLY version is >90d old must still be retained.
    await saveRawPayload(db, {
      sellerAccountId,
      source: "orders_v2026_01_01",
      externalId: "408-retain-single-old",
      payload: { v: "only" },
      fetchedAt: old120d,
    });

    // Superseded returns_report_* row >90d old must be preserved.
    await saveRawPayload(db, {
      sellerAccountId,
      source: "returns_report_GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE",
      externalId: "ret-1",
      payload: { row: 1 },
      fetchedAt: old120d,
    });
    await saveRawPayload(db, {
      sellerAccountId,
      source: "returns_report_GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE",
      externalId: "ret-1",
      payload: { row: 2 },
      fetchedAt: old100d,
    });

    await expect(pruneSupersededRawPayloads(db, { retentionDays: 0 })).rejects.toThrow(
      /retentionDays/,
    );

    const deletedCount = await pruneSupersededRawPayloads(db, { retentionDays: 90, now });
    expect(deletedCount).toBe(1);

    const remainingMulti = await db
      .select({ payload: rawPayloads.payload })
      .from(rawPayloads)
      .where(
        and(
          eq(rawPayloads.sellerAccountId, sellerAccountId),
          eq(rawPayloads.externalId, "408-retain-multi"),
        ),
      );
    expect(remainingMulti.map((row) => row.payload)).toEqual([{ v: 2 }]);

    const remainingSingleOld = await db
      .select({ payload: rawPayloads.payload })
      .from(rawPayloads)
      .where(
        and(
          eq(rawPayloads.sellerAccountId, sellerAccountId),
          eq(rawPayloads.externalId, "408-retain-single-old"),
        ),
      );
    expect(remainingSingleOld.map((row) => row.payload)).toEqual([{ v: "only" }]);

    const remainingReturns = await db
      .select({ payload: rawPayloads.payload })
      .from(rawPayloads)
      .where(
        and(eq(rawPayloads.sellerAccountId, sellerAccountId), eq(rawPayloads.externalId, "ret-1")),
      );
    expect(remainingReturns).toHaveLength(2);
  });

  it("rejects duplicate unique keys and invalid foreign keys", async (ctx) => {
    if (!testDb) {
      ctx.skip(skipReason ?? "PostgreSQL unreachable");
      return;
    }

    const { db } = testDb;

    // Duplicate (seller_account_id, stream) fails unique constraint
    await db.insert(syncState).values({
      sellerAccountId,
      stream: "orders",
    });

    await expect(
      db.insert(syncState).values({
        sellerAccountId,
        stream: "orders",
      }),
    ).rejects.toThrow();

    // Duplicate (order_id, order_item_id, type, subtype) with NULLS NOT DISTINCT fails
    const [existingOrder] = await db
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(
          eq(orders.sellerAccountId, sellerAccountId),
          eq(orders.amazonOrderId, "408-0000001-1111111"),
        ),
      )
      .limit(1);

    if (!existingOrder) throw new Error("Expected existing order");

    await expect(
      db.insert(orderProceedsLines).values({
        sellerAccountId,
        orderId: existingOrder.id,
        orderItemId: null,
        type: "ITEM",
        subtype: null,
        amountMinor: 100n,
        currency: "INR",
      }),
    ).rejects.toThrow();

    // Invalid FK fails
    await expect(
      db.insert(orders).values({
        sellerAccountId: "00000000-0000-0000-0000-000000000000",
        amazonOrderId: "408-bad-fk",
        createdTime: new Date(),
        lastUpdatedTime: new Date(),
      }),
    ).rejects.toThrow();
  });

  it("saveOrder validates malformed/drifted order payloads at the save boundary", async (ctx) => {
    if (!testDb) {
      ctx.skip(skipReason ?? "PostgreSQL unreachable");
      return;
    }
    const { db } = testDb;

    const fixture = FIXTURE_ORDERS[0];
    if (!fixture) throw new Error("Expected fixture order");
    const base = structuredClone(fixture);
    await expect(saveOrder(db, sellerAccountId, {} as unknown as Order)).rejects.toThrow(
      /missing non-empty orderId/,
    );
    await expect(
      saveOrder(db, sellerAccountId, { ...base, salesChannel: undefined } as unknown as Order),
    ).rejects.toThrow(/missing valid salesChannel/);
    await expect(
      saveOrder(db, sellerAccountId, { ...base, orderItems: "not-an-array" } as unknown as Order),
    ).rejects.toThrow(/missing valid orderItems array/);
    await expect(
      saveOrder(db, sellerAccountId, {
        ...base,
        orderItems: [{ orderItemId: "" }],
      } as unknown as Order),
    ).rejects.toThrow(/missing valid orderItemId/);
    await expect(
      saveOrder(db, sellerAccountId, {
        ...base,
        packages: [{ packageReferenceId: "" }],
      } as unknown as Order),
    ).rejects.toThrow(/missing valid packageReferenceId/);
    await expect(
      saveOrder(db, sellerAccountId, {
        ...base,
        orderAliases: { aliasType: "SELLER_ORDER_ID" },
      } as unknown as Order),
    ).rejects.toThrow(/invalid orderAliases/);
    await expect(
      saveOrder(db, sellerAccountId, {
        ...base,
        proceeds: { grandTotal: { amount: "10.00" } },
      } as unknown as Order),
    ).rejects.toThrow(/missing valid currencyCode/);
    await expect(
      saveOrder(db, sellerAccountId, {
        ...base,
        proceeds: { breakdowns: "not-an-array" },
      } as unknown as Order),
    ).rejects.toThrow(/proceeds\.breakdowns/);
    await expect(
      saveOrder(db, sellerAccountId, {
        ...base,
        programs: "PRIME",
      } as unknown as Order),
    ).rejects.toThrow(/invalid programs/);
  });

  it("removes disappeared items, proceeds lines, and packages on newer order updates", async (ctx) => {
    if (!testDb) {
      ctx.skip(skipReason ?? "PostgreSQL unreachable");
      return;
    }
    const { db } = testDb;

    const initialOrder: Order = {
      orderId: "408-9990001-0000001",
      createdTime: "2026-11-20T08:00:00.000Z",
      lastUpdatedTime: "2026-11-20T09:00:00.000Z",
      salesChannel: {
        channelName: "Amazon.in",
        marketplaceId: "A21TJRUUN4KGV",
      },
      fulfillment: {
        fulfillmentStatus: "SHIPPED",
        fulfilledBy: "MERCHANT",
      },
      proceeds: {
        grandTotal: { amount: "1000.00", currencyCode: "INR" },
        breakdowns: [
          { type: "ITEM", monetaryAmount: { amount: "900.00", currencyCode: "INR" } },
          {
            type: "TAX",
            subtype: "GST",
            monetaryAmount: { amount: "100.00", currencyCode: "INR" },
          },
        ],
      },
      orderItems: [
        {
          orderItemId: "item-keep",
          quantityOrdered: 1,
          product: { asin: "B0KEEP0001", sellerSku: "SKU-KEEP" },
          proceeds: {
            breakdowns: [
              { type: "ITEM", monetaryAmount: { amount: "500.00", currencyCode: "INR" } },
              {
                type: "SHIPPING",
                monetaryAmount: { amount: "50.00", currencyCode: "INR" },
              },
            ],
          },
        },
        {
          orderItemId: "item-drop",
          quantityOrdered: 1,
          product: { asin: "B0DROP0001", sellerSku: "SKU-DROP" },
          proceeds: {
            breakdowns: [
              { type: "ITEM", monetaryAmount: { amount: "450.00", currencyCode: "INR" } },
            ],
          },
        },
      ],
      packages: [
        {
          packageReferenceId: "pkg-keep",
          packageStatus: { status: "DELIVERED" },
        },
        {
          packageReferenceId: "pkg-drop",
          packageStatus: { status: "IN_TRANSIT" },
        },
      ],
    };

    const firstSave = await saveOrder(db, sellerAccountId, initialOrder);
    expect(firstSave.saved).toBe(true);
    expect(firstSave.created).toBe(true);

    // Partial update: drop one item, one order-level proceeds line, one item proceeds line, and one package.
    const trimmedOrder: Order = {
      ...initialOrder,
      lastUpdatedTime: "2026-11-20T10:00:00.000Z",
      proceeds: {
        grandTotal: { amount: "500.00", currencyCode: "INR" },
        breakdowns: [{ type: "ITEM", monetaryAmount: { amount: "500.00", currencyCode: "INR" } }],
      },
      orderItems: [
        {
          orderItemId: "item-keep",
          quantityOrdered: 1,
          product: { asin: "B0KEEP0001", sellerSku: "SKU-KEEP" },
          proceeds: {
            breakdowns: [
              { type: "ITEM", monetaryAmount: { amount: "500.00", currencyCode: "INR" } },
            ],
          },
        },
      ],
      packages: [
        {
          packageReferenceId: "pkg-keep",
          packageStatus: { status: "DELIVERED" },
        },
      ],
    };

    const secondSave = await saveOrder(db, sellerAccountId, trimmedOrder);
    expect(secondSave.saved).toBe(true);
    expect(secondSave.created).toBe(false);

    const remainingItems = await db
      .select({ amazonOrderItemId: orderItems.amazonOrderItemId })
      .from(orderItems)
      .where(eq(orderItems.orderId, firstSave.orderId));
    expect(remainingItems.map((row) => row.amazonOrderItemId)).toEqual(["item-keep"]);

    const remainingProceeds = await db
      .select({
        orderItemId: orderProceedsLines.orderItemId,
        type: orderProceedsLines.type,
        subtype: orderProceedsLines.subtype,
      })
      .from(orderProceedsLines)
      .where(eq(orderProceedsLines.orderId, firstSave.orderId));
    expect(remainingProceeds).toHaveLength(2);
    expect(remainingProceeds.map((row) => row.type)).toEqual(["ITEM", "ITEM"]);

    const remainingPackages = await db
      .select({
        packageReferenceId: orderPackages.packageReferenceId,
        status: orderPackages.status,
      })
      .from(orderPackages)
      .where(eq(orderPackages.orderId, firstSave.orderId));
    expect(remainingPackages).toEqual([{ packageReferenceId: "pkg-keep", status: "DELIVERED" }]);

    const siblingOrder: Order = {
      ...initialOrder,
      orderId: "408-9990002-0000002",
    };
    const siblingSave = await saveOrder(db, sellerAccountId, siblingOrder);
    expect(siblingSave.saved).toBe(true);
    expect(siblingSave.created).toBe(true);

    // Out-of-order older update must not overwrite or delete current child rows.
    const olderUpdate: Order = {
      ...initialOrder,
      lastUpdatedTime: "2026-11-20T09:30:00.000Z",
      orderItems: [],
      packages: undefined,
    };
    const staleResult = await saveOrder(db, sellerAccountId, olderUpdate);
    expect(staleResult).toEqual({
      saved: false,
      created: false,
      orderId: firstSave.orderId,
      skippedReason: "older_update",
    });

    // Empty children update: drop all items, proceeds, and packages for first order only.
    const emptiedOrder: Order = {
      ...trimmedOrder,
      lastUpdatedTime: "2026-11-20T11:00:00.000Z",
      proceeds: undefined,
      orderItems: [],
      packages: undefined,
    };

    const thirdSave = await saveOrder(db, sellerAccountId, emptiedOrder);
    expect(thirdSave.saved).toBe(true);
    expect(thirdSave.created).toBe(false);

    const itemsAfterClear = await db
      .select({ total: count() })
      .from(orderItems)
      .where(eq(orderItems.orderId, firstSave.orderId));
    const proceedsAfterClear = await db
      .select({ total: count() })
      .from(orderProceedsLines)
      .where(eq(orderProceedsLines.orderId, firstSave.orderId));
    const packagesAfterClear = await db
      .select({ total: count() })
      .from(orderPackages)
      .where(eq(orderPackages.orderId, firstSave.orderId));

    expect(itemsAfterClear[0]?.total).toBe(0);
    expect(proceedsAfterClear[0]?.total).toBe(0);
    expect(packagesAfterClear[0]?.total).toBe(0);

    const siblingItems = await db
      .select({ total: count() })
      .from(orderItems)
      .where(eq(orderItems.orderId, siblingSave.orderId));
    const siblingPackages = await db
      .select({ total: count() })
      .from(orderPackages)
      .where(eq(orderPackages.orderId, siblingSave.orderId));
    expect(siblingItems[0]?.total).toBe(2);
    expect(siblingPackages[0]?.total).toBe(2);
  });

  it("reports created atomically under concurrent saveOrder calls and preserves newer state", async (ctx) => {
    if (!testDb) {
      ctx.skip(skipReason ?? "PostgreSQL unreachable");
      return;
    }
    const { db } = testDb;

    const olderVersion: Order = {
      orderId: "408-9990003-0000003",
      createdTime: "2026-11-20T08:00:00.000Z",
      lastUpdatedTime: "2026-11-20T09:00:00.000Z",
      salesChannel: {
        channelName: "Amazon.in",
        marketplaceId: "A21TJRUUN4KGV",
      },
      orderItems: [
        {
          orderItemId: "item-race-1",
          quantityOrdered: 1,
          product: { asin: "B0RACE0001", sellerSku: "SKU-RACE" },
        },
      ],
      proceeds: {
        grandTotal: { amount: "500.00", currencyCode: "INR" },
        breakdowns: [{ type: "ITEM", monetaryAmount: { amount: "500.00", currencyCode: "INR" } }],
      },
    };
    const newerVersion: Order = {
      ...olderVersion,
      lastUpdatedTime: "2026-11-20T12:00:00.000Z",
      proceeds: {
        grandTotal: { amount: "900.00", currencyCode: "INR" },
        breakdowns: [{ type: "ITEM", monetaryAmount: { amount: "900.00", currencyCode: "INR" } }],
      },
    };

    const [olderResult, newerResult] = await Promise.all([
      saveOrder(db, sellerAccountId, olderVersion),
      saveOrder(db, sellerAccountId, newerVersion),
    ]);

    expect(olderResult.orderId).toBe(newerResult.orderId);
    expect([olderResult.created, newerResult.created].filter(Boolean)).toHaveLength(1);
    expect(newerResult.saved).toBe(true);

    const [persisted] = await db
      .select({
        lastUpdatedTime: orders.lastUpdatedTime,
        grandTotalMinor: orders.grandTotalMinor,
      })
      .from(orders)
      .where(eq(orders.id, newerResult.orderId));

    expect(persisted?.lastUpdatedTime.toISOString()).toBe("2026-11-20T12:00:00.000Z");
    expect(persisted?.grandTotalMinor).toBe(90000n);
  });
});
