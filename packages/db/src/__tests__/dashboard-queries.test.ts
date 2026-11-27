import type { Order } from "@amazonxbaj/shared";
import { FINANCE_TRANSACTION_FIXTURES, ORDER_FIXTURES } from "@amazonxbaj/shared/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ensureSellerAccount,
  getDashboardSummary,
  saveFinTransactions,
  saveOrder,
  saveOrderReturns,
  type FinanceTransactionInput,
} from "../index.ts";
import { createTestDatabase, type TestDatabase } from "../testing.ts";

const NOW = new Date("2026-11-27T12:00:00.000Z");

describe("getDashboardSummary", () => {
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

  it("returns zeros when no orders exist", async () => {
    const { db } = database();
    await ensureSellerAccount(db, "My store");
    expect(await getDashboardSummary(db, NOW)).toEqual({
      toShipCount: 0,
      lateRiskCount: 0,
      inTransitCount: 0,
      feesPendingCount: 0,
      toShipOrders: [],
    });
  });

  it("computes To ship, Late risk (<=24h), In transit (excluding RETURNED), Fees pending, and urgent list", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "My store");

    for (const order of ORDER_FIXTURES) {
      await saveOrder(db, account.id, order);
    }
    // Add PARTIALLY_SHIPPED order without shipByLatest (counts in To ship, not Late risk).
    const partialOrder: Order = {
      orderId: "408-9999001-0000001",
      createdTime: "2026-11-26T00:00:00.000Z",
      lastUpdatedTime: "2026-11-26T01:00:00.000Z",
      salesChannel: { marketplaceId: "A21TJRUUN4KGV" },
      fulfillment: { fulfillmentStatus: "PARTIALLY_SHIPPED", fulfilledBy: "MERCHANT" },
      orderItems: [{ orderItemId: "item-partial-1", quantityOrdered: 2 }],
    };
    await saveOrder(db, account.id, partialOrder);

    for (const orderId of ["408-1000010-1010101", "408-1000002-2222222", "408-1000003-3333333"]) {
      await saveFinTransactions(
        db,
        account.id,
        structuredClone(
          FINANCE_TRANSACTION_FIXTURES[orderId] ?? [],
        ) as unknown as FinanceTransactionInput[],
      );
    }

    // Mark 408-1000008-8888888 (package IN_TRANSIT, qty 1) as fully RETURNED -> excluded from In transit.
    await saveOrderReturns(db, account.id, [
      {
        fulfillmentType: "FBA",
        amazonOrderId: "408-1000008-8888888",
        sku: "LEHENGA-PK-M",
        asin: "B0TESTLEHG01",
        returnEventId: "LPN-IN-TRANSIT-RET",
        returnDate: new Date("2026-11-26T10:00:00.000Z"),
        quantity: 1,
        reason: null,
        status: null,
        resolution: null,
        rmaId: null,
        refundAmountMinor: null,
        currency: null,
        reportType: "GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA",
      },
    ]);

    const summary = await getDashboardSummary(db, NOW);
    // 5 UNSHIPPED fixtures + 1 PARTIALLY_SHIPPED = 6
    expect(summary.toShipCount).toBe(6);
    // 4 UNSHIPPED fixtures with shipByLatest <= 2026-11-28T12:00:00Z (overdue + due in 6h)
    expect(summary.lateRiskCount).toBe(4);
    // 408-1000002 (IN_TRANSIT) + 408-1000006 (SHIPPED); 408-1000008 excluded because RETURNED
    expect(summary.inTransitCount).toBe(2);
    // 13 total - 2 cancelled - 3 settled = 8
    expect(summary.feesPendingCount).toBe(8);

    // Ordered by shipByLatest asc nulls last
    expect(summary.toShipOrders.map((o) => o.amazonOrderId)).toEqual([
      "408-1000001-1111111",
      "408-1000005-5555555",
      "408-1000007-7777777",
      "408-1000011-1111112",
      "408-1000012-1212121",
      "408-9999001-0000001",
    ]);
    expect(summary.toShipOrders[2]?.unitsOrdered).toBe(3);
  });
});
