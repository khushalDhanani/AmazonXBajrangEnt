// Synthetic data only: invented order IDs, SKUs, ASINs and amounts.
import type { Order } from "@amazonxbaj/shared";
import { FINANCE_TRANSACTION_FIXTURES } from "@amazonxbaj/shared/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ensureSellerAccount,
  listOrdersWithoutProfit,
  saveFinTransactions,
  saveOrder,
  saveOrderReturns,
  upsertSkuCost,
  type FinanceTransactionInput,
} from "../index.ts";
import { createTestDatabase, type TestDatabase } from "../testing.ts";

const SOLD_SKU = "STOLE-BG-OS";

function makeOrder(
  orderId: string,
  day: number,
  sku: string,
  status: "SHIPPED" | "CANCELLED" = "SHIPPED",
): Order {
  const createdTime = `2026-11-${String(day).padStart(2, "0")}T00:00:00Z`;
  return {
    orderId,
    createdTime,
    lastUpdatedTime: createdTime,
    salesChannel: { channelName: "Amazon.in", marketplaceId: "A21TJRUUN4KGV" },
    fulfillment: { fulfillmentStatus: status, fulfilledBy: "MERCHANT" },
    orderItems: [
      {
        orderItemId: `${orderId}-item`,
        quantityOrdered: 2,
        product: { asin: "B0DATAQUAL", sellerSku: sku },
      },
    ],
  };
}

/** The synthetic sale fixture (2 units of STOLE-BG-OS) moved onto another order, with a status. */
function saleFor(orderId: string, status: "DEFERRED" | "RELEASED"): FinanceTransactionInput[] {
  const fixture = FINANCE_TRANSACTION_FIXTURES["408-1000010-1010101"] ?? [];
  return fixture.map((tx) =>
    JSON.parse(
      JSON.stringify({
        ...tx,
        transactionId: `${String(tx.transactionId)}-${orderId}`,
        transactionStatus: status,
      })
        .replaceAll("408-1000010-1010101", orderId)
        // The fixture has no ASIN; the order's ASIN makes the product check pass.
        .replaceAll(`"sku":"${SOLD_SKU}"`, `"sku":"${SOLD_SKU}","asin":"B0DATAQUAL"`),
    ),
  ) as FinanceTransactionInput[];
}

describe("listOrdersWithoutProfit", () => {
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

  it("puts each order without profit in exactly one group, per seller account", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason ?? "PostgreSQL unreachable");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Quality store");
    const other = await ensureSellerAccount(db, "Other store");
    await upsertSkuCost(db, {
      sellerAccountId: account.id,
      sku: SOLD_SKU,
      cogsMinor: 10000n,
      packagingMinor: 500n,
      gstRateBp: 500,
      gstMode: "inclusive",
    });

    // Posted, every input set: has profit, so never listed.
    await saveOrder(db, account.id, makeOrder("408-DQ-0000001", 1, SOLD_SKU));
    await saveFinTransactions(db, account.id, saleFor("408-DQ-0000001", "RELEASED"));
    // Deferred, every input set: an estimate exists.
    await saveOrder(db, account.id, makeOrder("408-DQ-0000002", 2, SOLD_SKU));
    await saveFinTransactions(db, account.id, saleFor("408-DQ-0000002", "DEFERRED"));
    // Deferred, returned with no mark, and Amazon lists a product the order does not: the
    // mismatch shows the finance reason, and the unmarked return leaves no estimate.
    await saveOrder(db, account.id, makeOrder("408-DQ-0000003", 3, SOLD_SKU));
    const extra = saleFor("408-DQ-0000003", "DEFERRED").map(
      (tx) =>
        JSON.parse(
          JSON.stringify(tx)
            .replaceAll(`"sku":"${SOLD_SKU}","asin":"B0DATAQUAL"`, `"sku":"SYN-DQ-EXTRA"`)
            .replaceAll('"transactionId":"', '"transactionId":"EXTRA-'),
        ) as FinanceTransactionInput,
    );
    await saveFinTransactions(db, account.id, [...saleFor("408-DQ-0000003", "DEFERRED"), ...extra]);
    await saveOrderReturns(db, account.id, [
      {
        fulfillmentType: "MFN",
        amazonOrderId: "408-DQ-0000003",
        sku: SOLD_SKU,
        asin: null,
        returnEventId: "408-DQ-0000003-RET",
        returnDate: new Date("2026-11-25T18:30:00.000Z"),
        quantity: 1,
        reason: null,
        status: "Approved",
        resolution: null,
        rmaId: null,
        refundAmountMinor: null,
        currency: null,
        reportType: "GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE",
      },
    ]);
    // Shipped, no transactions synced yet.
    await saveOrder(db, account.id, makeOrder("408-DQ-0000004", 4, SOLD_SKU));
    // Cancelled with no transactions.
    await saveOrder(db, account.id, makeOrder("408-DQ-0000005", 5, SOLD_SKU, "CANCELLED"));
    // A SKU with no saved cost: the missing input wins over "pending".
    await saveOrder(db, account.id, makeOrder("408-DQ-0000006", 6, "SYN-DQ-NOCOST"));
    // Another seller's order: never listed for this account.
    await saveOrder(db, other.id, makeOrder("408-DQ-0000007", 7, SOLD_SKU));

    const listed = await listOrdersWithoutProfit(db, account.id);
    // Newest first; the posted order and the other seller's order are left out.
    expect(listed.map((o) => [o.amazonOrderId, o.group])).toEqual([
      ["408-DQ-0000006", "cogs_not_set"],
      ["408-DQ-0000005", "not_applicable"],
      ["408-DQ-0000004", "pending"],
      ["408-DQ-0000003", "deferred_no_estimate"],
      ["408-DQ-0000002", "deferred_estimate"],
    ]);
    expect(listed[0]?.skus).toEqual(["SYN-DQ-NOCOST"]);
    expect(listed[0]?.createdTime.toISOString()).toBe("2026-11-06T00:00:00.000Z");
    expect((await listOrdersWithoutProfit(db, other.id)).map((o) => o.amazonOrderId)).toEqual([
      "408-DQ-0000007",
    ]);
  });
});
