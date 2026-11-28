import type { Order } from "@amazonxbaj/shared";
import { and, count, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ensureSellerAccount,
  orderItems,
  orderPackages,
  orderProceedsLines,
  orders,
  OrderValidationError,
  saveOrder,
} from "../index.ts";
import { createTestDatabase, type TestDatabase } from "../testing.ts";

const SALES_CHANNEL = {
  channelName: "Amazon.in",
  marketplaceId: "A21TJRUUN4KGV",
};

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    orderId: "408-SAVE-0000001",
    createdTime: "2026-11-20T08:00:00.000Z",
    lastUpdatedTime: "2026-11-20T09:00:00.000Z",
    salesChannel: SALES_CHANNEL,
    fulfillment: {
      fulfillmentStatus: "SHIPPED",
      fulfilledBy: "MERCHANT",
    },
    orderItems: [
      {
        orderItemId: "item-1",
        quantityOrdered: 1,
        product: { asin: "B0TEST0001", sellerSku: "SKU-TEST-1" },
      },
    ],
    ...overrides,
  };
}

describe("saveOrder", () => {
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

  it("persists nested proceeds breakdowns at both order level and item level", async (ctx) => {
    if (!testDb) {
      ctx.skip(skipReason ?? "PostgreSQL unreachable");
      return;
    }
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Nested proceeds store");

    const order = makeOrder({
      orderId: "408-NESTED-0000001",
      proceeds: {
        grandTotal: { amount: "185.00", currencyCode: "INR" },
        breakdowns: [
          {
            type: "TAX",
            breakdowns: [
              { type: "CGST", monetaryAmount: { amount: "90.00", currencyCode: "INR" } },
              {
                type: "SGST",
                subtype: "STATE_GST",
                monetaryAmount: { amount: "90.00", currencyCode: "INR" },
                breakdowns: [
                  { type: "CESS", monetaryAmount: { amount: "5.00", currencyCode: "INR" } },
                ],
              },
            ],
          },
        ],
      },
      orderItems: [
        {
          orderItemId: "nested-item-1",
          quantityOrdered: 1,
          product: { asin: "B0NEST0001", sellerSku: "SKU-NEST-1" },
          proceeds: {
            breakdowns: [
              {
                type: "PROMO",
                breakdowns: [
                  {
                    type: "COUPON",
                    monetaryAmount: { amount: "-50.00", currencyCode: "INR" },
                  },
                ],
              },
            ],
          },
        },
      ],
    });

    const saved = await saveOrder(db, account.id, order);
    expect(saved).toMatchObject({ saved: true, created: true });

    const [savedItem] = await db
      .select({ id: orderItems.id })
      .from(orderItems)
      .where(
        and(
          eq(orderItems.orderId, saved.orderId),
          eq(orderItems.amazonOrderItemId, "nested-item-1"),
        ),
      );
    expect(savedItem).toBeDefined();

    const lines = await db
      .select({
        orderItemId: orderProceedsLines.orderItemId,
        type: orderProceedsLines.type,
        subtype: orderProceedsLines.subtype,
        amountMinor: orderProceedsLines.amountMinor,
        currency: orderProceedsLines.currency,
      })
      .from(orderProceedsLines)
      .where(eq(orderProceedsLines.orderId, saved.orderId));

    expect(lines).toHaveLength(4);
    expect(lines).toEqual(
      expect.arrayContaining([
        {
          orderItemId: null,
          type: "TAX",
          subtype: "CGST",
          amountMinor: 9000n,
          currency: "INR",
        },
        {
          orderItemId: null,
          type: "TAX",
          subtype: "STATE_GST",
          amountMinor: 9000n,
          currency: "INR",
        },
        {
          orderItemId: null,
          type: "TAX",
          subtype: "CESS",
          amountMinor: 500n,
          currency: "INR",
        },
        {
          orderItemId: savedItem?.id ?? null,
          type: "PROMO",
          subtype: "COUPON",
          amountMinor: -5000n,
          currency: "INR",
        },
      ]),
    );
  });

  it("removes stale items, proceeds lines, and packages on newer updates and skips older_update", async (ctx) => {
    if (!testDb) {
      ctx.skip(skipReason ?? "PostgreSQL unreachable");
      return;
    }
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Stale children store");

    const v1 = makeOrder({
      orderId: "408-STALE-0000001",
      lastUpdatedTime: "2026-11-20T10:00:00.000Z",
      proceeds: {
        grandTotal: { amount: "1000.00", currencyCode: "INR" },
        breakdowns: [
          { type: "ITEM", monetaryAmount: { amount: "900.00", currencyCode: "INR" } },
          { type: "SHIPPING", monetaryAmount: { amount: "100.00", currencyCode: "INR" } },
        ],
      },
      orderItems: [
        { orderItemId: "keep-item", quantityOrdered: 1, product: { sellerSku: "SKU-KEEP" } },
        { orderItemId: "drop-item", quantityOrdered: 1, product: { sellerSku: "SKU-DROP" } },
      ],
      packages: [
        { packageReferenceId: "keep-pkg", packageStatus: { status: "DELIVERED" } },
        { packageReferenceId: "drop-pkg", packageStatus: { status: "IN_TRANSIT" } },
      ],
    });
    const r1 = await saveOrder(db, account.id, v1);
    expect(r1).toMatchObject({ saved: true, created: true });

    const v2 = makeOrder({
      orderId: "408-STALE-0000001",
      lastUpdatedTime: "2026-11-20T12:00:00.000Z",
      proceeds: {
        grandTotal: { amount: "900.00", currencyCode: "INR" },
        breakdowns: [{ type: "ITEM", monetaryAmount: { amount: "900.00", currencyCode: "INR" } }],
      },
      orderItems: [
        { orderItemId: "keep-item", quantityOrdered: 1, product: { sellerSku: "SKU-KEEP" } },
      ],
      packages: [{ packageReferenceId: "keep-pkg", packageStatus: { status: "DELIVERED" } }],
    });
    const r2 = await saveOrder(db, account.id, v2);
    expect(r2).toEqual({ saved: true, created: false, orderId: r1.orderId });

    // Stale older update is skipped and never removes kept children or reverts header.
    const older = makeOrder({
      orderId: "408-STALE-0000001",
      lastUpdatedTime: "2026-11-20T11:00:00.000Z",
      fulfillment: { fulfillmentStatus: "CANCELLED", fulfilledBy: "MERCHANT" },
      orderItems: [],
      packages: undefined,
    });
    const rOlder = await saveOrder(db, account.id, older);
    expect(rOlder).toEqual({
      saved: false,
      created: false,
      orderId: r1.orderId,
      skippedReason: "older_update",
    });

    const [itemsLeft] = await db
      .select({ total: count() })
      .from(orderItems)
      .where(eq(orderItems.orderId, r1.orderId));
    const [linesLeft] = await db
      .select({ total: count() })
      .from(orderProceedsLines)
      .where(eq(orderProceedsLines.orderId, r1.orderId));
    const [pkgsLeft] = await db
      .select({ total: count() })
      .from(orderPackages)
      .where(eq(orderPackages.orderId, r1.orderId));
    const [header] = await db
      .select({ fulfillmentStatus: orders.fulfillmentStatus })
      .from(orders)
      .where(eq(orders.id, r1.orderId));

    expect(itemsLeft?.total).toBe(1);
    expect(linesLeft?.total).toBe(1);
    expect(pkgsLeft?.total).toBe(1);
    expect(header?.fulfillmentStatus).toBe("SHIPPED");
  });

  it("rejects invalid and non-string timestamps across order and package fields", async (ctx) => {
    if (!testDb) {
      ctx.skip(skipReason ?? "PostgreSQL unreachable");
      return;
    }
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Timestamp validation store");

    // Invalid order data is a typed error, so the worker can tell it from a database blip.
    await expect(
      saveOrder(db, account.id, makeOrder({ orderId: "408-TS-1", createdTime: "not-a-date" })),
    ).rejects.toMatchObject({ name: "OrderValidationError", orderId: "408-TS-1" });
    await expect(
      saveOrder(db, account.id, makeOrder({ orderId: "408-TS-1", createdTime: "not-a-date" })),
    ).rejects.toBeInstanceOf(OrderValidationError);

    await expect(
      saveOrder(db, account.id, makeOrder({ orderId: "408-TS-1", createdTime: "not-a-date" })),
    ).rejects.toThrow("Order 408-TS-1 has invalid createdTime (invalid timestamp: not-a-date)");

    await expect(
      saveOrder(
        db,
        account.id,
        makeOrder({ orderId: "408-TS-2", lastUpdatedTime: "still-not-a-date" }),
      ),
    ).rejects.toThrow(
      "Order 408-TS-2 has invalid lastUpdatedTime (invalid timestamp: still-not-a-date)",
    );

    await expect(
      saveOrder(db, account.id, makeOrder({ orderId: "408-TS-3", createdTime: "" })),
    ).rejects.toThrow(/missing valid createdTime or lastUpdatedTime/);

    await expect(
      saveOrder(db, account.id, {
        ...makeOrder({ orderId: "408-TS-4" }),
        lastUpdatedTime: 1732089600000,
      } as unknown as Order),
    ).rejects.toThrow("Order 408-TS-4 has invalid lastUpdatedTime (expected string)");

    await expect(
      saveOrder(
        db,
        account.id,
        makeOrder({
          orderId: "408-TS-5",
          fulfillment: {
            fulfillmentStatus: "UNSHIPPED",
            shipByWindow: { latestDateTime: "bad-ship-by" },
          },
        }),
      ),
    ).rejects.toThrow(
      "Order 408-TS-5 has invalid fulfillment.shipByWindow.latestDateTime (invalid timestamp: bad-ship-by)",
    );

    await expect(
      saveOrder(
        db,
        account.id,
        makeOrder({
          orderId: "408-TS-6",
          fulfillment: {
            fulfillmentStatus: "UNSHIPPED",
            deliverByWindow: { latestDateTime: "bad-deliver-by" },
          },
        }),
      ),
    ).rejects.toThrow(
      "Order 408-TS-6 has invalid fulfillment.deliverByWindow.latestDateTime (invalid timestamp: bad-deliver-by)",
    );

    await expect(
      saveOrder(
        db,
        account.id,
        makeOrder({
          orderId: "408-TS-7",
          packages: [{ packageReferenceId: "pkg-bad-1", createdTime: "bad-pkg-created" }],
        }),
      ),
    ).rejects.toThrow(
      "Order 408-TS-7 package pkg-bad-1 has invalid createdTime (invalid timestamp: bad-pkg-created)",
    );

    await expect(
      saveOrder(
        db,
        account.id,
        makeOrder({
          orderId: "408-TS-8",
          packages: [{ packageReferenceId: "pkg-bad-2", shipTime: "bad-pkg-ship" }],
        }),
      ),
    ).rejects.toThrow(
      "Order 408-TS-8 package pkg-bad-2 has invalid shipTime (invalid timestamp: bad-pkg-ship)",
    );

    // Optional timestamp fields accept empty strings as null without throwing.
    const optionalEmpty = await saveOrder(
      db,
      account.id,
      makeOrder({
        orderId: "408-TS-OK",
        fulfillment: {
          fulfillmentStatus: "UNSHIPPED",
          shipByWindow: { latestDateTime: "" },
        },
        packages: [{ packageReferenceId: "pkg-empty-ts", shipTime: "" }],
      }),
    );
    expect(optionalEmpty.saved).toBe(true);
  });

  it("isolates identical amazonOrderIds and child rows across seller accounts", async (ctx) => {
    if (!testDb) {
      ctx.skip(skipReason ?? "PostgreSQL unreachable");
      return;
    }
    const { db } = testDb;
    const accountA = await ensureSellerAccount(db, "Scope A");
    const accountB = await ensureSellerAccount(db, "Scope B");
    const sharedOrderId = "408-COLLIDE-0000001";

    const saveB = await saveOrder(
      db,
      accountB.id,
      makeOrder({
        orderId: sharedOrderId,
        lastUpdatedTime: "2026-11-20T10:00:00.000Z",
        proceeds: { grandTotal: { amount: "500.00", currencyCode: "INR" } },
        orderItems: [
          { orderItemId: "shared-item", quantityOrdered: 2, product: { sellerSku: "SKU-B" } },
        ],
        packages: [{ packageReferenceId: "shared-pkg", packageStatus: { status: "IN_TRANSIT" } }],
      }),
    );
    const saveA = await saveOrder(
      db,
      accountA.id,
      makeOrder({
        orderId: sharedOrderId,
        lastUpdatedTime: "2026-11-20T12:00:00.000Z",
        proceeds: { grandTotal: { amount: "100.00", currencyCode: "INR" } },
        orderItems: [],
        packages: [],
      }),
    );

    expect(saveA.orderId).not.toBe(saveB.orderId);
    const [bItems] = await db
      .select({ total: count() })
      .from(orderItems)
      .where(eq(orderItems.orderId, saveB.orderId));
    const [bPackages] = await db
      .select({ total: count() })
      .from(orderPackages)
      .where(eq(orderPackages.orderId, saveB.orderId));
    const [bOrder] = await db
      .select({ grandTotalMinor: orders.grandTotalMinor })
      .from(orders)
      .where(eq(orders.id, saveB.orderId));

    expect(bItems?.total).toBe(1);
    expect(bPackages?.total).toBe(1);
    expect(bOrder?.grandTotalMinor).toBe(50000n);
  });
});
