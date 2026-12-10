// Synthetic data only: invented transaction IDs, order IDs, and amounts.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ensureSellerAccount,
  finBreakdownLines,
  finTransactions,
  getFinancialTransactionDetail,
  listFinancialTransactions,
} from "../index.ts";
import { createTestDatabase, type TestDatabase } from "../testing.ts";

describe("financial transactions query", () => {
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

  it("filters, searches, sorts, aggregates, and loads breakdown detail per seller account", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason ?? "PostgreSQL unreachable");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Tx query store");
    const other = await ensureSellerAccount(db, "Other tx store");

    const [tx1] = await db
      .insert(finTransactions)
      .values({
        sellerAccountId: account.id,
        transactionId: "TX-QUERY-1",
        amazonOrderId: "408-3333333-3333333",
        transactionType: "Shipment",
        transactionStatus: "RELEASED",
        description: "Order shipment",
        postedDate: new Date("2026-11-10T10:00:00.000Z"),
        totalAmountMinor: 75000n,
        currency: "INR",
        relatedIdentifiers: [
          { relatedIdentifierName: "ORDER_ID", relatedIdentifierValue: "408-3333333-3333333" },
          { relatedIdentifierName: "SETTLEMENT_ID", relatedIdentifierValue: "STL-TX-01" },
        ],
      })
      .returning({ id: finTransactions.id });

    await db.insert(finTransactions).values([
      {
        sellerAccountId: account.id,
        transactionId: "TX-QUERY-2",
        amazonOrderId: "408-4444444-4444444",
        transactionType: "Refund",
        transactionStatus: "DEFERRED",
        description: "Customer refund",
        postedDate: new Date("2026-11-12T10:00:00.000Z"),
        totalAmountMinor: -25000n,
        currency: "INR",
        relatedIdentifiers: [
          { relatedIdentifierName: "ORDER_ID", relatedIdentifierValue: "408-4444444-4444444" },
        ],
      },
      {
        sellerAccountId: other.id,
        transactionId: "TX-OTHER-1",
        amazonOrderId: "408-5555555-5555555",
        transactionType: "Shipment",
        transactionStatus: "RELEASED",
        postedDate: new Date("2026-11-12T10:00:00.000Z"),
        totalAmountMinor: 99900n,
        currency: "INR",
      },
    ]);

    if (!tx1) throw new Error("Expected tx1 insert");
    await db.insert(finBreakdownLines).values({
      sellerAccountId: account.id,
      finTransactionId: tx1.id,
      parentId: null,
      breakdownType: "ProductCharges",
      path: "items/0/ProductCharges",
      sku: "KURTI-TEST-1",
      asin: "B0TEST0001",
      amountMinor: 75000n,
      currency: "INR",
    });

    const all = await listFinancialTransactions(db, { sellerAccountId: account.id });
    expect(all.total).toBe(2);
    expect(all.aggregates).toEqual({
      totalCount: 2,
      releasedCount: 1,
      deferredCount: 1,
      currency: "INR",
      netAmountMinor: 50000n,
      creditsAmountMinor: 75000n,
      deductionsAmountMinor: -25000n,
    });
    expect(all.availableTypes).toEqual(["Refund", "Shipment"]);
    expect(all.availableStatuses).toEqual(["DEFERRED", "RELEASED"]);

    const searched = await listFinancialTransactions(db, {
      sellerAccountId: account.id,
      q: "408-3333333",
      type: "Shipment",
    });
    expect(searched.total).toBe(1);
    expect(searched.rows[0]?.settlementId).toBe("STL-TX-01");

    const detail = await getFinancialTransactionDetail(db, account.id, "TX-QUERY-1");
    expect(detail?.transaction.transactionId).toBe("TX-QUERY-1");
    expect(detail?.breakdowns).toHaveLength(1);
    expect(detail?.breakdowns[0]?.sku).toBe("KURTI-TEST-1");

    expect(await getFinancialTransactionDetail(db, account.id, "TX-OTHER-1")).toBeNull();
  });
});
