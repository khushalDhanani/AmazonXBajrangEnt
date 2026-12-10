// Synthetic data only: invented transaction IDs, settlement references, and amounts.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ensureSellerAccount,
  finBreakdownLines,
  finTransactions,
  getSettlementDetail,
  listSettlements,
} from "../index.ts";
import { createTestDatabase, type TestDatabase } from "../testing.ts";

describe("settlements", () => {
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

  it("ignores ORDER_ID-only transactions and never fabricates settlements", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason ?? "PostgreSQL unreachable");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Order-only store");

    await db.insert(finTransactions).values({
      sellerAccountId: account.id,
      transactionId: "TX-ORDER-ONLY-1",
      amazonOrderId: "408-0000001-0000001",
      transactionType: "Shipment",
      transactionStatus: "RELEASED",
      postedDate: new Date("2026-11-15T10:00:00.000Z"),
      totalAmountMinor: 50000n,
      currency: "INR",
      relatedIdentifiers: [
        { relatedIdentifierName: "ORDER_ID", relatedIdentifierValue: "408-0000001-0000001" },
      ],
    });

    expect(await listSettlements(db, account.id)).toEqual([]);
    expect(await getSettlementDetail(db, account.id, "408-0000001-0000001")).toBeNull();
  });

  it("groups transactions with SETTLEMENT_ID or FINANCIAL_EVENT_GROUP_ID and reconciles credits & deductions", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason ?? "PostgreSQL unreachable");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Settlement store");

    const [tx1] = await db
      .insert(finTransactions)
      .values({
        sellerAccountId: account.id,
        transactionId: "TX-STL-1",
        amazonOrderId: "408-1111111-1111111",
        transactionType: "Shipment",
        transactionStatus: "RELEASED",
        postedDate: new Date("2026-11-10T08:00:00.000Z"),
        totalAmountMinor: 82000n,
        currency: "INR",
        relatedIdentifiers: [
          { relatedIdentifierName: "ORDER_ID", relatedIdentifierValue: "408-1111111-1111111" },
          { relatedIdentifierName: "SETTLEMENT_ID", relatedIdentifierValue: "STL-SYNTH-001" },
        ],
      })
      .returning({ id: finTransactions.id });

    if (!tx1) throw new Error("Expected tx1 insert");

    await db.insert(finBreakdownLines).values([
      {
        sellerAccountId: account.id,
        finTransactionId: tx1.id,
        parentId: null,
        breakdownType: "ProductCharges",
        path: "items/0/ProductCharges",
        amountMinor: 100000n,
        currency: "INR",
      },
      {
        sellerAccountId: account.id,
        finTransactionId: tx1.id,
        parentId: null,
        breakdownType: "AmazonFees",
        path: "items/0/AmazonFees",
        amountMinor: -15000n,
        currency: "INR",
      },
      {
        sellerAccountId: account.id,
        finTransactionId: tx1.id,
        parentId: null,
        breakdownType: "Tax",
        path: "items/0/Tax",
        amountMinor: -3000n,
        currency: "INR",
      },
    ]);

    const [tx2] = await db
      .insert(finTransactions)
      .values({
        sellerAccountId: account.id,
        transactionId: "TX-STL-2",
        amazonOrderId: "408-2222222-2222222",
        transactionType: "Shipment",
        transactionStatus: "DEFERRED",
        postedDate: new Date("2026-11-12T12:00:00.000Z"),
        totalAmountMinor: 40000n,
        currency: "INR",
        relatedIdentifiers: [
          {
            relatedIdentifierName: "FINANCIAL_EVENT_GROUP_ID",
            relatedIdentifierValue: "FEG-SYNTH-002",
          },
        ],
      })
      .returning({ id: finTransactions.id });

    if (!tx2) throw new Error("Expected tx2 insert");

    await db.insert(finBreakdownLines).values({
      sellerAccountId: account.id,
      finTransactionId: tx2.id,
      parentId: null,
      breakdownType: "Sales",
      path: "items/0/Sales",
      amountMinor: 40000n,
      currency: "INR",
    });

    const summaries = await listSettlements(db, account.id);
    expect(summaries).toHaveLength(2);

    const stl = summaries.find((s) => s.settlementId === "STL-SYNTH-001");
    expect(stl).toMatchObject({
      settlementId: "STL-SYNTH-001",
      identifierType: "SETTLEMENT_ID",
      totalCreditsMinor: 100000n,
      totalDeductionsMinor: -18000n,
      netSettlementMinor: 82000n,
      status: "Released",
      transactionCount: 1,
    });

    const feg = summaries.find((s) => s.settlementId === "FEG-SYNTH-002");
    expect(feg?.status).toBe("Deferred");

    const detail = await getSettlementDetail(db, account.id, "STL-SYNTH-001");
    expect(detail).not.toBeNull();
    if (!detail) return;
    expect(detail.summary.totalCreditsMinor + detail.summary.totalDeductionsMinor).toBe(
      detail.summary.netSettlementMinor,
    );
    expect(detail.credits).toEqual([{ label: "Product sales", amountMinor: 100000n }]);
    expect(detail.deductions).toEqual([
      { label: "Referral, closing & fulfilment fees", amountMinor: -15000n },
      { label: "Taxes", amountMinor: -3000n },
    ]);
    expect(detail.transactions).toHaveLength(1);
    expect(detail.transactions[0]?.transactionId).toBe("TX-STL-1");
  });
});
