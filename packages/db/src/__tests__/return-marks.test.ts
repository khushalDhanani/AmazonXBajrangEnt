// Synthetic data only: invented order IDs, SKUs, ASINs and amounts.
import type { Order } from "@amazonxbaj/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ensureSellerAccount,
  listOrdersAwaitingReturnMark,
  saveFinTransactions,
  saveOrder,
  saveOrderReturns,
  setOrderCostTreatment,
  setOrderItemCostTreatment,
  type OrderReturnInput,
} from "../index.ts";
import { createTestDatabase, type TestDatabase } from "../testing.ts";

function makeOrder(orderId: string, createdTime: string, sku: string): Order {
  return {
    orderId,
    createdTime,
    lastUpdatedTime: createdTime,
    salesChannel: { channelName: "Amazon.in", marketplaceId: "A21TJRUUN4KGV" },
    fulfillment: { fulfillmentStatus: "SHIPPED", fulfilledBy: "MERCHANT" },
    orderItems: [
      {
        orderItemId: `${orderId}-item`,
        quantityOrdered: 2,
        product: { asin: "B0RETMARK1", sellerSku: sku },
      },
    ],
  };
}

function returned(amazonOrderId: string, sku: string, quantity: number): OrderReturnInput {
  return {
    fulfillmentType: "MFN",
    amazonOrderId,
    sku,
    asin: null,
    returnEventId: `${amazonOrderId}-RET`,
    returnDate: new Date("2026-11-25T18:30:00.000Z"),
    quantity,
    reason: null,
    status: "Approved",
    resolution: null,
    rmaId: null,
    refundAmountMinor: null,
    currency: null,
    reportType: "GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE",
  };
}

describe("listOrdersAwaitingReturnMark", () => {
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

  it("lists returned orders until they are marked, per seller account", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason ?? "PostgreSQL unreachable");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Marks store");
    const other = await ensureSellerAccount(db, "Other store");

    const older = await saveOrder(
      db,
      account.id,
      makeOrder("408-MARK-0000001", "2026-11-01T00:00:00Z", "SYN-MARK-A"),
    );
    const newer = await saveOrder(
      db,
      account.id,
      makeOrder("408-MARK-0000002", "2026-11-02T00:00:00Z", "SYN-MARK-B"),
    );
    // Returned per the report, then marked on the item: never listed.
    await saveOrder(
      db,
      account.id,
      makeOrder("408-MARK-0000003", "2026-11-03T00:00:00Z", "SYN-MARK-C"),
    );
    // Not returned: never listed.
    await saveOrder(
      db,
      account.id,
      makeOrder("408-MARK-0000004", "2026-11-04T00:00:00Z", "SYN-MARK-D"),
    );
    // Another seller's returned order: never listed for this account.
    await saveOrder(
      db,
      other.id,
      makeOrder("408-MARK-0000005", "2026-11-05T00:00:00Z", "SYN-MARK-E"),
    );
    // A Refund with no returns-report row: the returned quantity is not known.
    const refundOnly = await saveOrder(
      db,
      account.id,
      makeOrder("408-MARK-0000006", "2026-11-06T00:00:00Z", "SYN-MARK-F"),
    );

    await saveOrderReturns(db, account.id, [
      returned("408-MARK-0000001", "SYN-MARK-A", 1),
      returned("408-MARK-0000002", "SYN-MARK-B", 2),
      returned("408-MARK-0000003", "SYN-MARK-C", 1),
    ]);
    // The other seller also has an order with the same Amazon order ID as this seller's return.
    await saveOrder(
      db,
      other.id,
      makeOrder("408-MARK-0000001", "2026-11-01T00:00:00Z", "SYN-MARK-A"),
    );
    await saveOrderReturns(db, other.id, [
      returned("408-MARK-0000005", "SYN-MARK-E", 1),
      returned("408-MARK-0000001", "SYN-MARK-A", 1),
    ]);
    await saveFinTransactions(db, account.id, [
      {
        transactionId: "TX-MARK-REFUND",
        transactionType: "Refund",
        transactionStatus: "RELEASED",
        description: "Refund",
        postedDate: "2026-11-10T00:00:00.000Z",
        totalAmount: { currencyCode: "INR", currencyAmount: -100 },
        relatedIdentifiers: [
          { relatedIdentifierName: "ORDER_ID", relatedIdentifierValue: "408-MARK-0000006" },
        ],
        items: [],
      },
    ]);
    await setOrderItemCostTreatment(
      db,
      account.id,
      "408-MARK-0000003",
      "408-MARK-0000003-item",
      "lost",
      null,
    );

    const waiting = await listOrdersAwaitingReturnMark(db, account.id);
    // Newest first; the item-marked, not-returned and other-seller orders are left out.
    expect(waiting.map((o) => o.amazonOrderId)).toEqual([
      "408-MARK-0000006",
      "408-MARK-0000002",
      "408-MARK-0000001",
    ]);
    expect(waiting.map((o) => o.id)).toEqual([refundOnly.orderId, newer.orderId, older.orderId]);
    expect(waiting[0]?.items).toEqual([
      { sku: "SYN-MARK-F", quantityOrdered: 2, returnedQuantity: null },
    ]);
    expect(waiting[1]?.items).toEqual([
      { sku: "SYN-MARK-B", quantityOrdered: 2, returnedQuantity: 2 },
    ]);
    expect(waiting[1]?.createdTime.toISOString()).toBe("2026-11-02T00:00:00.000Z");

    // An order-level mark (what the bulk screen saves) removes the order from the list.
    await setOrderCostTreatment(db, account.id, "408-MARK-0000002", "recovered");
    await setOrderCostTreatment(db, account.id, "408-MARK-0000006", "lost");
    expect(
      (await listOrdersAwaitingReturnMark(db, account.id)).map((o) => o.amazonOrderId),
    ).toEqual(["408-MARK-0000001"]);
    // Removing the mark puts it back.
    await setOrderCostTreatment(db, account.id, "408-MARK-0000002", null);
    expect(
      (await listOrdersAwaitingReturnMark(db, account.id)).map((o) => o.amazonOrderId),
    ).toEqual(["408-MARK-0000002", "408-MARK-0000001"]);
    expect((await listOrdersAwaitingReturnMark(db, other.id)).map((o) => o.amazonOrderId)).toEqual([
      "408-MARK-0000005",
      "408-MARK-0000001",
    ]);
  });
});
