import { FINANCE_TRANSACTION_FIXTURES, ORDER_FIXTURES } from "@amazonxbaj/shared/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  computeOrderCostAndProfit,
  ensureSellerAccount,
  getOrderDetail,
  getOrderFinanceDetail,
  getPendingFinancesCount,
  listFinanceOrders,
  listFinancesSyncStatus,
  listOrderFinTransactions,
  listSkuCostsCatalog,
  saveFinTransactions,
  saveOrder,
  summarizeTransactionBreakdowns,
  upsertSkuCost,
  type FinanceTransactionInput,
} from "../index.ts";
import { createTestDatabase, type TestDatabase } from "../testing.ts";

function fixtureTxs(orderId: string): FinanceTransactionInput[] {
  return structuredClone(
    FINANCE_TRANSACTION_FIXTURES[orderId] ?? [],
  ) as unknown as FinanceTransactionInput[];
}

describe("finance summary, breakdown grouping, and SKU costs", () => {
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

  it("groups item breakdowns into verified buckets + Other/unclassified and matches fixture totals", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "My store");

    for (const orderId of ["408-1000010-1010101", "408-1000002-2222222", "408-1000003-3333333"]) {
      await saveFinTransactions(db, account.id, fixtureTxs(orderId));
    }

    const notReturned = summarizeTransactionBreakdowns(
      await listOrderFinTransactions(db, account.id, "408-1000010-1010101"),
    );
    expect(notReturned).toMatchObject({
      status: "deferred",
      transactionCount: 2,
      currency: "INR",
      productChargesMinor: 67627n,
      taxMinor: 12173n,
      tcsMinor: -338n,
      amazonFeesMinor: -14514n,
      promoRebatesMinor: 0n,
      otherChargesMinor: 0n,
      netSettlementMinor: 64948n,
      promoLines: [],
      otherLines: [],
    });
    expect(notReturned.feeLines).toEqual([
      { breakdownType: "FixedClosingFee", amountMinor: -5664n, currency: "INR" },
      { breakdownType: "MFNPostageFee", amountMinor: -8850n, currency: "INR" },
    ]);

    const partialReturn = summarizeTransactionBreakdowns(
      await listOrderFinTransactions(db, account.id, "408-1000002-2222222"),
    );
    expect(partialReturn).toMatchObject({
      status: "deferred",
      currency: "INR",
      productChargesMinor: 71949n,
      taxMinor: 12951n,
      tcsMinor: -360n,
      amazonFeesMinor: -5664n,
      otherChargesMinor: -500n,
      netSettlementMinor: 78376n,
    });
    expect(partialReturn.otherLines).toEqual([
      { breakdownType: "SyntheticUnknownCharge", amountMinor: -500n, currency: "INR" },
    ]);

    const fullReturn = summarizeTransactionBreakdowns(
      await listOrderFinTransactions(db, account.id, "408-1000003-3333333"),
    );
    expect(fullReturn).toMatchObject({
      status: "deferred",
      currency: "INR",
      productChargesMinor: 0n,
      taxMinor: 0n,
      tcsMinor: 0n,
      amazonFeesMinor: -5664n,
      otherChargesMinor: 0n,
      netSettlementMinor: -5664n,
    });

    const pending = summarizeTransactionBreakdowns([]);
    expect(pending.status).toBe("pending");
    expect(pending.netSettlementMinor).toBeNull();

    // Real Amazon maturity creates a RELEASED pair alongside DEFERRED_RELEASED; never double-count.
    await saveFinTransactions(db, account.id, [
      {
        transactionId: "TX-MAT-DEF",
        transactionType: "Shipment",
        transactionStatus: "DEFERRED_RELEASED",
        description: "Order Payment",
        postedDate: "2026-11-13T06:56:25.000Z",
        totalAmount: { currencyCode: "INR", currencyAmount: 490.03 },
        relatedIdentifiers: [
          { relatedIdentifierName: "ORDER_ID", relatedIdentifierValue: "408-MATURE-1" },
          { relatedIdentifierName: "RELEASE_TRANSACTION_ID", relatedIdentifierValue: "TX-MAT-REL" },
        ],
        items: [
          {
            breakdowns: [
              {
                breakdownType: "ProductCharges",
                breakdownAmount: { currencyCode: "INR", currencyAmount: 522.86 },
              },
              {
                breakdownType: "Tax",
                breakdownAmount: { currencyCode: "INR", currencyAmount: 26.14 },
              },
              {
                breakdownType: "TaxCollectedAtSource",
                breakdownAmount: { currencyCode: "INR", currencyAmount: -2.33 },
              },
              {
                breakdownType: "AmazonFees",
                breakdownAmount: { currencyCode: "INR", currencyAmount: -56.64 },
              },
            ],
          },
        ],
      },
      {
        transactionId: "TX-MAT-REL",
        transactionType: "Shipment",
        transactionStatus: "RELEASED",
        description: "Order Payment",
        postedDate: "2026-11-27T10:14:49.000Z",
        totalAmount: { currencyCode: "INR", currencyAmount: 490.03 },
        relatedIdentifiers: [
          { relatedIdentifierName: "ORDER_ID", relatedIdentifierValue: "408-MATURE-1" },
          {
            relatedIdentifierName: "DEFERRED_TRANSACTION_ID",
            relatedIdentifierValue: "TX-MAT-DEF",
          },
        ],
        items: [
          {
            breakdowns: [
              {
                breakdownType: "ProductCharges",
                breakdownAmount: { currencyCode: "INR", currencyAmount: 522.86 },
              },
              {
                breakdownType: "Tax",
                breakdownAmount: { currencyCode: "INR", currencyAmount: 26.14 },
              },
              {
                breakdownType: "TaxCollectedAtSource",
                breakdownAmount: { currencyCode: "INR", currencyAmount: -2.33 },
              },
              {
                breakdownType: "AmazonFees",
                breakdownAmount: { currencyCode: "INR", currencyAmount: -56.64 },
              },
            ],
          },
        ],
      },
    ]);
    const matured = summarizeTransactionBreakdowns(
      await listOrderFinTransactions(db, account.id, "408-MATURE-1"),
    );
    expect(matured.status).toBe("posted");
    expect(matured.transactionCount).toBe(1);
    expect(matured.netSettlementMinor).toBe(49003n);
    expect(matured.productChargesMinor).toBe(52286n);

    // PromoRebates (OurPriceDiscount) is classified into promoRebatesMinor, not Other / unclassified.
    await saveFinTransactions(db, account.id, [
      {
        transactionId: "TX-PROMO-1",
        transactionType: "Shipment",
        transactionStatus: "DEFERRED",
        description: "Order Payment",
        postedDate: "2026-11-20T06:00:00.000Z",
        totalAmount: { currencyCode: "INR", currencyAmount: 463.89 },
        relatedIdentifiers: [
          { relatedIdentifierName: "ORDER_ID", relatedIdentifierValue: "408-PROMO-1" },
        ],
        items: [
          {
            breakdowns: [
              {
                breakdownType: "ProductCharges",
                breakdownAmount: { currencyCode: "INR", currencyAmount: 522.86 },
              },
              {
                breakdownType: "PromoRebates",
                breakdownAmount: { currencyCode: "INR", currencyAmount: -26.14 },
                breakdowns: [
                  {
                    breakdownType: "OurPriceDiscount",
                    breakdownAmount: { currencyCode: "INR", currencyAmount: -26.14 },
                  },
                ],
              },
              {
                breakdownType: "Tax",
                breakdownAmount: { currencyCode: "INR", currencyAmount: 26.14 },
              },
              {
                breakdownType: "TaxCollectedAtSource",
                breakdownAmount: { currencyCode: "INR", currencyAmount: -2.33 },
              },
              {
                breakdownType: "AmazonFees",
                breakdownAmount: { currencyCode: "INR", currencyAmount: -56.64 },
              },
            ],
          },
        ],
      },
    ]);
    const promoSummary = summarizeTransactionBreakdowns(
      await listOrderFinTransactions(db, account.id, "408-PROMO-1"),
    );
    expect(promoSummary).toMatchObject({
      status: "deferred",
      currency: "INR",
      promoRebatesMinor: -2614n,
      otherChargesMinor: 0n,
      netSettlementMinor: 46389n,
      otherLines: [],
    });
    expect(promoSummary.promoLines).toEqual([
      { breakdownType: "OurPriceDiscount", amountMinor: -2614n, currency: "INR" },
    ]);
  });

  it("computes conservative COGS + packaging profit and keeps missing/null costs as null", () => {
    const settledSummary = {
      status: "deferred" as const,
      currency: "INR",
      netSettlementMinor: 78376n,
    };

    // Null packaging -> missing, never treated as zero.
    const incomplete = computeOrderCostAndProfit(
      [{ sku: "KURTI-RD-L", quantityOrdered: 2 }],
      new Map([
        [
          "KURTI-RD-L",
          { sku: "KURTI-RD-L", cogsMinor: 30000n, packagingMinor: null, currency: "INR" },
        ],
      ]),
      settledSummary,
    );
    expect(incomplete.totalCostMinor).toBeNull();
    expect(incomplete.netProfitMinor).toBeNull();
    expect(incomplete.missingCostSkus).toEqual(["KURTI-RD-L"]);

    // Explicit zero packaging (0n) IS valid and deducts 2 * 30000n.
    const zeroPackaging = computeOrderCostAndProfit(
      [{ sku: "KURTI-RD-L", quantityOrdered: 2 }],
      new Map([
        [
          "KURTI-RD-L",
          { sku: "KURTI-RD-L", cogsMinor: 30000n, packagingMinor: 0n, currency: "INR" },
        ],
      ]),
      settledSummary,
    );
    expect(zeroPackaging).toEqual({
      currency: "INR",
      totalCogsMinor: 60000n,
      totalPackagingMinor: 0n,
      totalCostMinor: 60000n,
      netProfitMinor: 18376n,
      missingCostSkus: [],
    });

    // Pending finances keeps netProfitMinor null even when SKU costs exist.
    const pendingProfit = computeOrderCostAndProfit(
      [{ sku: "KURTI-RD-L", quantityOrdered: 2 }],
      new Map([
        [
          "KURTI-RD-L",
          { sku: "KURTI-RD-L", cogsMinor: 30000n, packagingMinor: 2500n, currency: "INR" },
        ],
      ]),
      { status: "pending", currency: null, netSettlementMinor: null },
    );
    expect(pendingProfit.totalCostMinor).toBe(65000n);
    expect(pendingProfit.netProfitMinor).toBeNull();
  });

  it("manages SKU costs catalog, pending count, and finance order aggregates", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "My store");
    for (const order of ORDER_FIXTURES) {
      await saveOrder(db, account.id, order);
    }
    for (const orderId of ["408-1000010-1010101", "408-1000002-2222222", "408-1000003-3333333"]) {
      await saveFinTransactions(db, account.id, fixtureTxs(orderId));
    }

    // ORDER_FIXTURES has 12 orders: 1 CANCELLED (408-1000009-9999999), 3 settled -> 8 pending.
    const cancelledCount = ORDER_FIXTURES.filter(
      (o) => o.fulfillment?.fulfillmentStatus === "CANCELLED",
    ).length;
    expect(await getPendingFinancesCount(db)).toBe(ORDER_FIXTURES.length - cancelledCount - 3);

    // Before SKU costs: net settlement is summed (64948 + 78376 - 5664 = 137660n), net profit null.
    const beforeCosts = await listFinanceOrders(db, { limit: 50 });
    expect(beforeCosts.aggregates.settledOrdersCount).toBe(3);
    expect(beforeCosts.aggregates.settledMissingCostsCount).toBe(3);
    expect(beforeCosts.aggregates.promoRebatesMinor).toBe(0n);
    expect(beforeCosts.aggregates.netSettlementMinor).toBe(137660n);
    expect(beforeCosts.aggregates.netProfitMinor).toBeNull();
    expect(beforeCosts.aggregates.unclassifiedTotals).toEqual([
      { breakdownType: "SyntheticUnknownCharge", amountMinor: -500n, currency: "INR" },
    ]);

    // Catalog lists synced SKUs with null costs initially.
    const catalogBefore = await listSkuCostsCatalog(db);
    expect(catalogBefore.rows.some((r) => r.sku === "KURTI-RD-L" && r.cogsMinor === null)).toBe(
      true,
    );

    // Validation rejects negative cost or empty SKU.
    await expect(
      upsertSkuCost(db, { sku: " ", cogsMinor: 100n, packagingMinor: 10n }),
    ).rejects.toThrow(/SKU/);
    await expect(
      upsertSkuCost(db, { sku: "KURTI-RD-L", cogsMinor: -1n, packagingMinor: 10n }),
    ).rejects.toThrow(/COGS/);

    // Enter SKU costs for all 3 settled orders' SKUs.
    await upsertSkuCost(db, { sku: "STOLE-BG-OS", cogsMinor: 15000n, packagingMinor: 2000n });
    await upsertSkuCost(db, { sku: "KURTI-RD-L", cogsMinor: 30000n, packagingMinor: 2500n });
    await upsertSkuCost(db, { sku: "SAREE-SLK-MR", cogsMinor: 80000n, packagingMinor: 5000n });

    const afterCosts = await listFinanceOrders(db, { limit: 50, financeStatus: "settled" });
    expect(afterCosts.total).toBe(3);
    expect(afterCosts.aggregates.settledMissingCostsCount).toBe(0);
    // Total cost = 2*(15000+2000) + 2*(30000+2500) + 1*(80000+5000) = 34000 + 65000 + 85000 = 184000n
    // Net profit = 137660 - 184000 = -46340n
    expect(afterCosts.aggregates.netProfitMinor).toBe(-46340n);

    // Order finance detail for 408-1000002-2222222.
    const row2 = afterCosts.rows.find((r) => r.amazonOrderId === "408-1000002-2222222");
    if (!row2) throw new Error("expected order 2");
    const detailOrder = await getOrderDetail(db, row2.id);
    if (!detailOrder) throw new Error("expected detail order");
    const detailFin = await getOrderFinanceDetail(
      db,
      detailOrder.sellerAccountId,
      detailOrder.amazonOrderId,
      detailOrder.items,
    );
    expect(detailFin.costAndProfit.netProfitMinor).toBe(13376n);
    expect(await listFinancesSyncStatus(db)).toHaveLength(1);

    // Cancelled orders with no transactions show not_applicable and null COGS even if SKU cost exists.
    await upsertSkuCost(db, { sku: "DUPATTA-YL-OS", cogsMinor: 10000n, packagingMinor: 1000n });
    const allOrders = await listFinanceOrders(db, { limit: 50 });
    const cancelledRow = allOrders.rows.find((r) => r.amazonOrderId === "408-1000004-4444444");
    expect(cancelledRow?.finance.status).toBe("not_applicable");
    expect(cancelledRow?.costAndProfit.totalCostMinor).toBeNull();
  });
});
