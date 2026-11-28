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
  saveRawPayload,
  summarizeTransactionBreakdowns,
  upsertSkuCost,
  type FinanceTransactionInput,
} from "../index.ts";
import { rawPayloads } from "../schema.ts";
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
      status: "posted" as const,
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
    expect(incomplete.profitUnavailableReason).toBe("missing_costs");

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
      profitUnavailableReason: null,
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
    expect(pendingProfit.profitUnavailableReason).toBe("pending");
  });

  it("applies SKU costs per order item and quantity, and only derives profit from posted finances", () => {
    const costs = new Map([
      ["A", { sku: "A", cogsMinor: 10001n, packagingMinor: 99n, currency: "INR" }],
      ["B", { sku: "B", cogsMinor: 2550n, packagingMinor: 0n, currency: "INR" }],
    ]);
    const posted = { status: "posted" as const, currency: "INR", netSettlementMinor: 100000n };
    // Multi-SKU order with SKU A on two item lines: every line counts once, by its own quantity.
    const items = [
      { sku: "A", quantityOrdered: 3 },
      { sku: "B", quantityOrdered: 1 },
      { sku: " A ", quantityOrdered: 2 },
    ];
    const multi = computeOrderCostAndProfit(items, costs, posted);
    // COGS = 5 * 10001 + 2550 = 52555; packaging = 5 * 99 = 495; total = 53050 (exact paise).
    expect(multi).toEqual({
      currency: "INR",
      totalCogsMinor: 52555n,
      totalPackagingMinor: 495n,
      totalCostMinor: 53050n,
      netProfitMinor: 46950n,
      profitUnavailableReason: null,
      missingCostSkus: [],
    });

    // Deferred (not yet released) finances never produce a profit, even with complete costs.
    const deferred = computeOrderCostAndProfit(items, costs, { ...posted, status: "deferred" });
    expect(deferred.totalCostMinor).toBe(53050n);
    expect(deferred.netProfitMinor).toBeNull();
    expect(deferred.profitUnavailableReason).toBe("deferred");

    // A posted summary without a net amount (mixed currency) is not treated as zero.
    const noNet = computeOrderCostAndProfit(items, costs, { ...posted, netSettlementMinor: null });
    expect(noNet.netProfitMinor).toBeNull();
    expect(noNet.profitUnavailableReason).toBe("finance_unavailable");

    // One SKU without a cost record makes the whole order's cost missing, never partial or zero.
    const missingOne = computeOrderCostAndProfit(
      [...items, { sku: "C", quantityOrdered: 1 }, { sku: "C", quantityOrdered: 4 }],
      costs,
      posted,
    );
    expect(missingOne.totalCostMinor).toBeNull();
    expect(missingOne.totalCogsMinor).toBeNull();
    expect(missingOne.netProfitMinor).toBeNull();
    expect(missingOne.missingCostSkus).toEqual(["C"]);
    expect(missingOne.profitUnavailableReason).toBe("missing_costs");

    // Unknown quantity or SKU is missing item data, not quantity one.
    for (const bad of [
      { sku: "A", quantityOrdered: null },
      { sku: null, quantityOrdered: 1 },
    ]) {
      const result = computeOrderCostAndProfit([bad], costs, posted);
      expect(result.totalCostMinor).toBeNull();
      expect(result.profitUnavailableReason).toBe("missing_item_data");
    }

    // An order with no synced items has no cost.
    expect(computeOrderCostAndProfit([], costs, posted).profitUnavailableReason).toBe(
      "missing_item_data",
    );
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

    // All 3 fixture orders are DEFERRED: they are totalled as deferred (64948 + 78376 - 5664 =
    // 137660n), never as posted settlement, and produce no net profit.
    const beforeCosts = await listFinanceOrders(db, { limit: 50 });
    expect(beforeCosts.aggregates.postedOrdersCount).toBe(0);
    expect(beforeCosts.aggregates.deferredOrdersCount).toBe(3);
    expect(beforeCosts.aggregates.deferredNetMinor).toBe(137660n);
    expect(beforeCosts.aggregates.deferredCurrency).toBe("INR");
    expect(beforeCosts.aggregates.netSettlementMinor).toBeNull();
    expect(beforeCosts.aggregates.amazonFeesMinor).toBeNull();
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
    // Costs are now complete, but deferred finances still give no profit.
    expect(afterCosts.rows.map((r) => r.costAndProfit.totalCostMinor).sort()).toEqual([
      34000n,
      65000n,
      85000n,
    ]);
    expect(
      afterCosts.rows.every((r) => r.costAndProfit.profitUnavailableReason === "deferred"),
    ).toBe(true);
    expect(afterCosts.aggregates.netProfitMinor).toBeNull();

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
    expect(detailFin.costAndProfit.totalCostMinor).toBe(65000n);
    expect(detailFin.costAndProfit.netProfitMinor).toBeNull();
    expect(detailFin.costAndProfit.profitUnavailableReason).toBe("deferred");
    expect(await listFinancesSyncStatus(db)).toHaveLength(1);

    // Cancelled orders with no transactions show not_applicable and null COGS even if SKU cost exists.
    await upsertSkuCost(db, { sku: "DUPATTA-YL-OS", cogsMinor: 10000n, packagingMinor: 1000n });
    const allOrders = await listFinanceOrders(db, { limit: 50 });
    const cancelledRow = allOrders.rows.find((r) => r.amazonOrderId === "408-1000004-4444444");
    expect(cancelledRow?.finance.status).toBe("not_applicable");
    expect(cancelledRow?.costAndProfit.totalCostMinor).toBeNull();
  });

  it("derives posted profit, keeps SKU costs and Amazon transactions independent", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "My store");
    for (const order of ORDER_FIXTURES) {
      await saveOrder(db, account.id, order);
    }
    // Synthetic RELEASED (posted) copies of the DEFERRED fixtures.
    const released = (orderId: string) =>
      fixtureTxs(orderId).map((tx) => ({ ...tx, transactionStatus: "RELEASED" }));
    const settledIds = ["408-1000010-1010101", "408-1000002-2222222", "408-1000003-3333333"];
    // Save the way the finances sync does: raw payload per transaction, then the mapped rows.
    const syncFinances = async () => {
      for (const orderId of settledIds) {
        const txs = released(orderId);
        for (const tx of txs) {
          await saveRawPayload(db, {
            sellerAccountId: account.id,
            source: "finances_v2024_06_19",
            externalId: String(tx.transactionId),
            payload: tx,
          });
        }
        await saveFinTransactions(db, account.id, txs);
      }
    };
    await syncFinances();

    const before = await listFinanceOrders(db, { limit: 50 });
    expect(before.aggregates.postedOrdersCount).toBe(3);
    expect(before.aggregates.deferredOrdersCount).toBe(0);
    expect(before.aggregates.deferredNetMinor).toBeNull();
    expect(before.aggregates.netSettlementMinor).toBe(137660n);
    expect(before.aggregates.postedMissingProfitCount).toBe(3);
    expect(before.aggregates.netProfitMinor).toBeNull();
    expect(
      before.rows
        .filter((r) => settledIds.includes(r.amazonOrderId))
        .every((r) => r.costAndProfit.profitUnavailableReason === "missing_costs"),
    ).toBe(true);

    const txsBefore = await Promise.all(
      settledIds.map((id) => listOrderFinTransactions(db, account.id, id)),
    );
    const rawBefore = await db.select().from(rawPayloads);
    expect(rawBefore.length).toBeGreaterThan(0);

    // Two of three SKUs costed: the aggregate stays null instead of summing a partial profit.
    await upsertSkuCost(db, { sku: "STOLE-BG-OS", cogsMinor: 15000n, packagingMinor: 2000n });
    await upsertSkuCost(db, { sku: "KURTI-RD-L", cogsMinor: 30000n, packagingMinor: 2500n });
    const partial = await listFinanceOrders(db, { limit: 50, financeStatus: "settled" });
    expect(partial.aggregates.postedMissingProfitCount).toBe(1);
    expect(partial.aggregates.netProfitMinor).toBeNull();

    await upsertSkuCost(db, { sku: "SAREE-SLK-MR", cogsMinor: 80000n, packagingMinor: 5000n });
    const after = await listFinanceOrders(db, { limit: 50, financeStatus: "settled" });
    expect(after.aggregates.postedMissingProfitCount).toBe(0);
    // Total cost = 2*(15000+2000) + 2*(30000+2500) + 1*(80000+5000) = 184000n
    // Net profit = 137660 - 184000 = -46340n
    expect(after.aggregates.netProfitMinor).toBe(-46340n);
    // Amazon totals are unchanged by SKU costs.
    expect(after.aggregates.netSettlementMinor).toBe(137660n);
    expect(after.aggregates.amazonFeesMinor).toBe(before.aggregates.amazonFeesMinor);
    expect(
      after.rows.find((r) => r.amazonOrderId === "408-1000002-2222222")?.costAndProfit,
    ).toMatchObject({ totalCostMinor: 65000n, netProfitMinor: 13376n });

    // SKU cost edits leave Amazon transactions and their raw payloads untouched.
    const txsAfter = await Promise.all(
      settledIds.map((id) => listOrderFinTransactions(db, account.id, id)),
    );
    expect(txsAfter).toEqual(txsBefore);
    expect(await db.select().from(rawPayloads)).toEqual(rawBefore);

    // Re-running the finances save (as the sync does) leaves SKU costs untouched.
    const costsBefore = (await listSkuCostsCatalog(db)).rows;
    await syncFinances();
    expect((await listSkuCostsCatalog(db)).rows).toEqual(costsBefore);
    expect((await listFinanceOrders(db, { limit: 50 })).aggregates.netProfitMinor).toBe(-46340n);
  });
});
