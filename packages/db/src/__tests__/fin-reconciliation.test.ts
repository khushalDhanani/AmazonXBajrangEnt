// Synthetic data only: invented order IDs, transaction IDs, and amounts.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ensureSellerAccount,
  finBreakdownLines,
  finTransactions,
  getFinanceReconciliation,
  orders,
} from "../index.ts";
import { createTestDatabase, type TestDatabase } from "../testing.ts";

describe("finance reconciliation", () => {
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

  it("checks order-to-finances coverage and detects transaction breakdown discrepancies", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason ?? "PostgreSQL unreachable");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Reconciliation store");

    await db.insert(orders).values([
      {
        sellerAccountId: account.id,
        amazonOrderId: "408-7777777-7777771",
        createdTime: new Date("2026-11-10T10:00:00.000Z"),
        lastUpdatedTime: new Date("2026-11-10T10:00:00.000Z"),
        fulfillmentStatus: "SHIPPED",
      },
      {
        sellerAccountId: account.id,
        amazonOrderId: "408-7777777-7777772",
        createdTime: new Date("2026-11-11T10:00:00.000Z"),
        lastUpdatedTime: new Date("2026-11-11T10:00:00.000Z"),
        fulfillmentStatus: "UNSHIPPED",
      },
      {
        sellerAccountId: account.id,
        amazonOrderId: "408-7777777-7777773",
        createdTime: new Date("2026-11-11T10:00:00.000Z"),
        lastUpdatedTime: new Date("2026-11-11T10:00:00.000Z"),
        fulfillmentStatus: "CANCELLED",
      },
    ]);

    const [txOk, txMismatch] = await db
      .insert(finTransactions)
      .values([
        {
          sellerAccountId: account.id,
          transactionId: "TX-REC-OK",
          amazonOrderId: "408-7777777-7777771",
          transactionType: "Shipment",
          transactionStatus: "RELEASED",
          postedDate: new Date("2026-11-10T12:00:00.000Z"),
          totalAmountMinor: 50000n,
          currency: "INR",
          relatedIdentifiers: [
            { relatedIdentifierName: "SETTLEMENT_ID", relatedIdentifierValue: "STL-REC-1" },
          ],
        },
        {
          sellerAccountId: account.id,
          transactionId: "TX-REC-BAD",
          amazonOrderId: null,
          transactionType: "Adjustment",
          transactionStatus: "RELEASED",
          postedDate: new Date("2026-11-12T12:00:00.000Z"),
          totalAmountMinor: 10000n,
          currency: "INR",
        },
      ])
      .returning({ id: finTransactions.id });

    if (!txOk || !txMismatch) throw new Error("Expected transaction inserts");

    await db.insert(finBreakdownLines).values([
      {
        sellerAccountId: account.id,
        finTransactionId: txOk.id,
        parentId: null,
        breakdownType: "ProductCharges",
        path: "items/0/ProductCharges",
        amountMinor: 50000n,
        currency: "INR",
      },
      {
        sellerAccountId: account.id,
        finTransactionId: txMismatch.id,
        parentId: null,
        breakdownType: "Other",
        path: "items/0/Other",
        amountMinor: 9000n,
        currency: "INR",
      },
    ]);

    const recon = await getFinanceReconciliation(db, { sellerAccountId: account.id });
    expect(recon.nonCancelledOrdersCount).toBe(2);
    expect(recon.ordersWithFinancesCount).toBe(1);
    expect(recon.ordersPendingFinancesCount).toBe(1);
    expect(recon.totalTransactionsCount).toBe(2);
    expect(recon.reconciledTransactionsCount).toBe(1);
    expect(recon.mismatchedTransactionsCount).toBe(1);
    expect(recon.transactionsWithoutOrderIdCount).toBe(1);
    expect(recon.transactionsWithoutSettlementIdCount).toBe(1);
    expect(recon.discrepancies).toHaveLength(1);
    expect(recon.discrepancies[0]).toMatchObject({
      transactionId: "TX-REC-BAD",
      transactionTotalMinor: 10000n,
      breakdownSumMinor: 9000n,
      differenceMinor: 1000n,
    });
  });
});
