// Synthetic data only: invented transaction IDs, SKUs, and amounts.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ensureSellerAccount,
  finBreakdownLines,
  finTransactions,
  getFeeAnalysis,
} from "../index.ts";
import { createTestDatabase, type TestDatabase } from "../testing.ts";

describe("fee analysis", () => {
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

  it("aggregates AmazonFees by type and SKU without double-counting breakdowns/ trees", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason ?? "PostgreSQL unreachable");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Fee analysis store");

    const [tx] = await db
      .insert(finTransactions)
      .values({
        sellerAccountId: account.id,
        transactionId: "TX-FEE-1",
        amazonOrderId: "408-6666666-6666666",
        transactionType: "Shipment",
        transactionStatus: "RELEASED",
        postedDate: new Date("2026-11-15T10:00:00.000Z"),
        totalAmountMinor: 82000n,
        currency: "INR",
      })
      .returning({ id: finTransactions.id });

    if (!tx) throw new Error("Expected tx insert");

    // Duplicate transaction-level breakdowns/ tree must be ignored when items/ exists.
    await db.insert(finBreakdownLines).values({
      sellerAccountId: account.id,
      finTransactionId: tx.id,
      parentId: null,
      breakdownType: "AmazonFees",
      path: "breakdowns/0",
      amountMinor: -11800n,
      currency: "INR",
    });

    const [itemFeeRoot] = await db
      .insert(finBreakdownLines)
      .values({
        sellerAccountId: account.id,
        finTransactionId: tx.id,
        parentId: null,
        breakdownType: "AmazonFees",
        path: "items/0/AmazonFees",
        sku: "SKU-FEE-1",
        asin: "B0FEE00001",
        amountMinor: -11800n,
        currency: "INR",
      })
      .returning({ id: finBreakdownLines.id });

    if (!itemFeeRoot) throw new Error("Expected itemFeeRoot insert");

    await db.insert(finBreakdownLines).values([
      {
        sellerAccountId: account.id,
        finTransactionId: tx.id,
        parentId: itemFeeRoot.id,
        breakdownType: "Commission",
        path: "items/0/AmazonFees/Commission",
        sku: "SKU-FEE-1",
        asin: "B0FEE00001",
        amountMinor: -10000n,
        currency: "INR",
      },
      {
        sellerAccountId: account.id,
        finTransactionId: tx.id,
        parentId: itemFeeRoot.id,
        breakdownType: "Tax",
        path: "items/0/AmazonFees/Tax",
        sku: "SKU-FEE-1",
        asin: "B0FEE00001",
        amountMinor: -1800n,
        currency: "INR",
      },
    ]);

    const result = await getFeeAnalysis(db, { sellerAccountId: account.id });
    expect(result.currency).toBe("INR");
    expect(result.totalFeesMinor).toBe(-11800n);
    expect(result.baseFeesMinor).toBe(-10000n);
    expect(result.feeGstMinor).toBe(-1800n);
    expect(result.transactionCount).toBe(1);
    expect(result.byFeeType).toEqual([
      { feeType: "Commission", lineCount: 1, amountMinor: -10000n, sharePercent: "84.7%" },
      { feeType: "Tax", lineCount: 1, amountMinor: -1800n, sharePercent: "15.2%" },
    ]);
    expect(result.bySku).toEqual([
      {
        sku: "SKU-FEE-1",
        asin: "B0FEE00001",
        transactionCount: 1,
        baseFeesMinor: -10000n,
        feeGstMinor: -1800n,
        totalFeesMinor: -11800n,
      },
    ]);
  });
});
