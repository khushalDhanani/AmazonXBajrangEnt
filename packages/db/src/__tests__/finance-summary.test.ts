import { FINANCE_TRANSACTION_FIXTURES, ORDER_FIXTURES } from "@amazonxbaj/shared/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  computeOrderProfit,
  ensureSellerAccount,
  getOrderDetail,
  getOrderFinanceDetail,
  getPendingFinancesCount,
  listFinanceOrders,
  listFinancesSyncStatus,
  listOrderFinTransactions,
  listSkuCatalog,
  saveFinTransactions,
  saveOrder,
  saveRawPayload,
  setOrderCostTreatment,
  summarizeTransactionBreakdowns,
  upsertSkuCost,
  type FinanceTransactionInput,
  type FinTransactionWithBreakdowns,
  type OrderCostItemInput,
  type SkuCostLookup,
} from "../index.ts";
import {
  activeFinTransactions,
  OrderNotFoundError,
  reconcileTransaction,
  supersededFinTransactionIds,
} from "../finance-summary.ts";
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
      promoRebatesMinor: null,
      otherChargesMinor: null,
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
      otherChargesMinor: null,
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
      otherChargesMinor: null,
      netSettlementMinor: 46389n,
      otherLines: [],
    });
    expect(promoSummary.promoLines).toEqual([
      { breakdownType: "OurPriceDiscount", amountMinor: -2614n, currency: "INR" },
    ]);
  });

  // Synthetic in-memory transactions for the pure profit tests.
  type Line = FinTransactionWithBreakdowns["breakdownLines"][number];
  let lineSeq = 0;
  function line(
    txId: string,
    path: string,
    amountMinor: bigint,
    product: { sku?: string | null; asin?: string | null } = {},
    parentId: string | null = null,
  ): Line {
    lineSeq += 1;
    return {
      id: `line-${lineSeq}`,
      sellerAccountId: "seller",
      finTransactionId: txId,
      parentId,
      breakdownType: path.split("/").at(-1) ?? "UNKNOWN",
      path,
      sku: product.sku ?? null,
      asin: product.asin ?? null,
      amountMinor,
      currency: "INR",
      createdAt: new Date(0),
      updatedAt: new Date(0),
    };
  }
  function tx(
    id: string,
    type: string,
    status: string,
    totalAmountMinor: bigint,
    breakdownLines: Line[],
  ): FinTransactionWithBreakdowns {
    return {
      id,
      sellerAccountId: "seller",
      transactionId: `TX-TEST-${id}`,
      amazonOrderId: "408-0000000-0000000",
      transactionType: type,
      transactionStatus: status,
      description: null,
      postedDate: new Date(0),
      totalAmountMinor,
      currency: "INR",
      relatedIdentifiers: null,
      createdAt: new Date(0),
      updatedAt: new Date(0),
      breakdownLines,
    };
  }
  const A = { sku: "SKU-A", asin: "B0TESTA0001" };
  const B = { sku: "SKU-B", asin: "B0TESTB0001" };
  const items: OrderCostItemInput[] = [
    { ...A, quantityOrdered: 3 },
    { ...B, quantityOrdered: 1 },
    { ...A, quantityOrdered: 2 },
  ];
  const sale = (status = "RELEASED") =>
    tx("sale", "Shipment", status, 100000n, [
      line("sale", "items/0/ProductCharges", 70000n, A),
      line("sale", "items/1/ProductCharges", 30000n, B),
    ]);
  const fee = () =>
    tx("fee", "ServiceFee", "RELEASED", -5000n, [line("fee", "items/0/AmazonFees", -5000n)]);
  const costs = () =>
    new Map<string, SkuCostLookup>([
      [
        "SKU-A",
        {
          sku: "SKU-A",
          cogsMinor: 10001n,
          packagingMinor: 99n,
          gstRateBp: 1250,
          gstMode: "exclusive",
          currency: "INR",
        },
      ],
      [
        "SKU-B",
        {
          sku: "SKU-B",
          cogsMinor: 2550n,
          packagingMinor: 0n,
          gstRateBp: 500,
          gstMode: "inclusive",
          currency: "INR",
        },
      ],
    ]);
  function profitFor(
    transactions: FinTransactionWithBreakdowns[],
    skuCosts = costs(),
    returnTreatment: "recovered" | "lost" | null = null,
    orderItems: typeof items = items,
    hasReportedReturn = false,
  ) {
    const finance = summarizeTransactionBreakdowns(transactions);
    return computeOrderProfit({
      items: orderItems,
      transactions,
      finance,
      skuCosts,
      returnTreatment,
      hasReportedReturn,
    });
  }

  it("computes per-SKU profit over every item line and quantity, with GST by mode", () => {
    const profit = profitFor([sale(), fee()]);
    expect(profit.reason).toBeNull();
    expect(profit.productChecks.every((c) => c.issue === null)).toBe(true);
    // SKU-A: qty 3 + 2 = 5. COGS 5 * 10001 = 50005, packing 5 * 99 = 495, GST exclusive 12.5% of
    // 50500 = 6312.5 -> 6313 (half up, once per SKU), profit 70000 - 50005 - 495 - 6313 = 13187.
    expect(profit.skus[0]).toMatchObject({
      sku: "SKU-A",
      quantity: 5,
      amazonNetMinor: 70000n,
      cogsMinor: 50005n,
      packingMinor: 495n,
      gstMinor: 6313n,
      gstIncludedMinor: null,
      profitMinor: 13187n,
      reason: null,
    });
    // SKU-B inclusive 5%: nothing deducted; 2550 * 5 / 105 = 121.43 -> 121 shown as included.
    expect(profit.skus[1]).toMatchObject({
      sku: "SKU-B",
      quantity: 1,
      gstMinor: 0n,
      gstIncludedMinor: 121n,
      profitMinor: 27450n,
    });
    expect(profit.unattributedNetMinor).toBe(-5000n);
    expect(profit.amazonNetMinor).toBe(95000n);
    // 95000 - (50005 + 2550) - 495 - 6313 = 35637 = 13187 + 27450 - 5000.
    expect(profit.totalProfitMinor).toBe(35637n);
    expect(profit.netByTransactionType).toEqual([
      { breakdownType: "ServiceFee", amountMinor: -5000n, currency: "INR" },
      { breakdownType: "Shipment", amountMinor: 100000n, currency: "INR" },
    ]);
  });

  it("never treats a missing input as zero", () => {
    const noB = costs();
    noB.delete("SKU-B");
    const missing = profitFor([sale(), fee()], noB);
    expect(missing.skus[1]).toMatchObject({
      cogsMinor: null,
      profitMinor: null,
      reason: "cogs_not_set",
    });
    expect(missing.skus[0]?.profitMinor).toBe(13187n);
    expect(missing.totalCogsMinor).toBeNull();
    expect(missing.totalProfitMinor).toBeNull();
    expect(missing.reason).toBe("cogs_not_set");

    for (const [patch, reason] of [
      [{ packagingMinor: null }, "packing_not_set"],
      [{ gstRateBp: null }, "gst_rate_not_set"],
      [{ gstMode: null }, "gst_mode_not_set"],
    ] as const) {
      const map = costs();
      const a = map.get("SKU-A");
      if (!a) throw new Error("expected SKU-A");
      map.set("SKU-A", { ...a, ...patch });
      const result = profitFor([sale(), fee()], map);
      expect(result.skus[0]?.reason).toBe(reason);
      expect(result.skus[0]?.profitMinor).toBeNull();
      expect(result.totalProfitMinor).toBeNull();
    }

    // Unknown quantity is missing item data, never quantity one.
    const noQty = profitFor([sale(), fee()], costs(), null, [{ ...A, quantityOrdered: null }]);
    expect(noQty.skus[0]).toMatchObject({
      quantity: null,
      cogsMinor: null,
      reason: "missing_item_data",
    });
  });

  it("flags SKU/ASIN disagreements and skips their profit", () => {
    const wrongAsin = tx("sale", "Shipment", "RELEASED", 100000n, [
      line("sale", "items/0/ProductCharges", 70000n, { sku: "SKU-A", asin: "B0OTHER0001" }),
      line("sale", "items/1/ProductCharges", 30000n, B),
      line("sale", "items/2/ProductCharges", 0n, { sku: "SKU-Z", asin: "B0TESTZ0001" }),
    ]);
    const profit = profitFor([wrongAsin]);
    expect(profit.productChecks[0]).toMatchObject({
      orderAsin: "B0TESTA0001",
      financeAsin: "B0OTHER0001",
      issue: "ASIN differs",
    });
    expect(profit.productChecks.at(-1)).toMatchObject({
      orderSku: null,
      financeSku: "SKU-Z",
      issue: "Not in Orders API items",
    });
    expect(profit.skus[0]).toMatchObject({ reason: "sku_mismatch", profitMinor: null });
    expect(profit.skus[1]?.profitMinor).toBe(27450n);
    expect(profit.totalProfitMinor).toBeNull();
    expect(profit.reason).toBe("sku_mismatch");

    const noFinanceAsin = profitFor(
      [
        tx("sale", "Shipment", "RELEASED", 70000n, [
          line("sale", "items/0/ProductCharges", 70000n, { sku: "SKU-A" }),
        ]),
      ],
      costs(),
      null,
      [{ ...A, quantityOrdered: 1 }],
    );
    expect(noFinanceAsin.productChecks[0]?.issue).toBe("ASIN missing in Finances");
    expect(noFinanceAsin.skus[0]?.reason).toBe("sku_mismatch");
  });

  it("needs the seller's mark on returned orders and keeps sale and refund separate", () => {
    const refund = tx("refund", "Refund", "RELEASED", -60000n, [
      line("refund", "items/0/ProductCharges", -60000n, A),
    ]);
    const unmarked = profitFor([sale(), refund]);
    expect(unmarked.isReturned).toBe(true);
    expect(unmarked.netByTransactionType).toEqual([
      { breakdownType: "Refund", amountMinor: -60000n, currency: "INR" },
      { breakdownType: "Shipment", amountMinor: 100000n, currency: "INR" },
    ]);
    expect(unmarked.reason).toBe("return_unmarked");
    expect(unmarked.totalProfitMinor).toBeNull();

    const recovered = profitFor([sale(), refund], costs(), "recovered");
    expect(recovered.skus[0]).toMatchObject({
      amazonNetMinor: 10000n,
      cogsMinor: 0n,
      packingMinor: 0n,
      gstMinor: 0n,
      profitMinor: 10000n,
    });
    // "Recovered" covers the whole order, so SKU-B is not charged either.
    expect(recovered.skus[1]).toMatchObject({ cogsMinor: 0n, profitMinor: 30000n });
    expect(recovered.totalProfitMinor).toBe(40000n);

    const lost = profitFor([sale(), refund], costs(), "lost");
    expect(lost.skus[0]?.profitMinor).toBe(10000n - 50005n - 495n - 6313n);
    expect(lost.totalProfitMinor).toBe(40000n - 52555n - 495n - 6313n);
  });

  it("treats a return in the returns reports as returned before the refund posts", () => {
    const unmarked = profitFor([sale()], costs(), null, items, true);
    expect(unmarked.isReturned).toBe(true);
    expect(unmarked.reason).toBe("return_unmarked");
    expect(unmarked.totalProfitMinor).toBeNull();

    // Without a report row and without a Refund, the same sale is a normal sale.
    expect(profitFor([sale()], costs(), "lost").isReturned).toBe(false);

    expect(profitFor([sale()], costs(), "recovered", items, true).totalProfitMinor).toBe(100000n);
    expect(profitFor([sale()], costs(), "lost", items, true).totalProfitMinor).toBe(
      100000n - 52555n - 495n - 6313n,
    );
  });

  it("drops a deferred row only when it is explicitly linked to a present release", () => {
    const withLinks = (
      t: FinTransactionWithBreakdowns,
      links: { relatedIdentifierName: string; relatedIdentifierValue: string }[],
    ): FinTransactionWithBreakdowns => ({ ...t, relatedIdentifiers: links });
    const deferredSale = sale("DEFERRED_RELEASED");
    const releasedRefund = tx("refund", "Refund", "RELEASED", -60000n, [
      line("refund", "items/0/ProductCharges", -60000n, A),
    ]);
    const releasedSale = { ...sale(), id: "sale-rel", transactionId: "TX-TEST-sale-rel" };

    // An unrelated RELEASED refund does not supersede the deferred sale.
    const unlinked = [deferredSale, releasedRefund];
    expect(supersededFinTransactionIds(unlinked).size).toBe(0);
    expect(activeFinTransactions(unlinked)).toHaveLength(2);
    expect(summarizeTransactionBreakdowns(unlinked).netSettlementMinor).toBe(40000n);

    // A release ID that was not synced keeps the deferred row.
    const missingRelease = withLinks(deferredSale, [
      { relatedIdentifierName: "RELEASE_TRANSACTION_ID", relatedIdentifierValue: "TX-NOT-SYNCED" },
    ]);
    expect(supersededFinTransactionIds([missingRelease, releasedRefund]).size).toBe(0);

    // Linked from the deferred row, or back from the released row: dropped once.
    const forward = withLinks(deferredSale, [
      {
        relatedIdentifierName: "RELEASE_TRANSACTION_ID",
        relatedIdentifierValue: "TX-TEST-sale-rel",
      },
    ]);
    expect([...supersededFinTransactionIds([forward, releasedSale])]).toEqual(["TX-TEST-sale"]);
    const backward = withLinks(releasedSale, [
      { relatedIdentifierName: "DEFERRED_TRANSACTION_ID", relatedIdentifierValue: "TX-TEST-sale" },
    ]);
    expect([...supersededFinTransactionIds([deferredSale, backward])]).toEqual(["TX-TEST-sale"]);
    expect(summarizeTransactionBreakdowns([deferredSale, backward]).netSettlementMinor).toBe(
      100000n,
    );
  });

  it("labels a saved cost in another currency as a currency mismatch", () => {
    const usdCosts = costs();
    const skuA = usdCosts.get("SKU-A");
    if (!skuA) throw new Error("expected SKU-A cost");
    usdCosts.set("SKU-A", { ...skuA, currency: "USD" });
    const profit = profitFor([sale(), fee()], usdCosts);
    expect(profit.skus[0]).toMatchObject({
      sku: "SKU-A",
      reason: "currency_mismatch",
      cogsMinor: null,
      profitMinor: null,
    });
    expect(profit.skus[1]?.reason).toBeNull();
    expect(profit.reason).toBe("currency_mismatch");
    expect(profit.totalProfitMinor).toBeNull();
  });

  it("carries each Orders API item's ID into its product check", () => {
    const withIds = items.map((item, index) => ({ ...item, orderItemId: `item-${index}` }));
    const onlyFinance = tx("extra", "Shipment", "RELEASED", 0n, [
      line("extra", "items/0/ProductCharges", 0n, { sku: "SKU-Z", asin: "B0TESTZ0001" }),
    ]);
    const profit = profitFor([sale(), onlyFinance], costs(), null, withIds);
    expect(profit.productChecks.map((c) => c.orderItemId)).toEqual([
      "item-0",
      "item-1",
      "item-2",
      null,
    ]);
    expect(profit.productChecks.at(-1)?.financeSku).toBe("SKU-Z");
  });

  it("counts only active transactions when the lines are in more than one currency", () => {
    const released = {
      ...sale(),
      id: "sale-rel",
      transactionId: "TX-TEST-sale-rel",
      breakdownLines: [
        line("sale-rel", "items/0/ProductCharges", 70000n, A),
        { ...line("sale-rel", "items/1/ProductCharges", 30000n, B), currency: "USD" },
      ],
    };
    const deferred: FinTransactionWithBreakdowns = {
      ...sale("DEFERRED_RELEASED"),
      relatedIdentifiers: [
        {
          relatedIdentifierName: "RELEASE_TRANSACTION_ID",
          relatedIdentifierValue: "TX-TEST-sale-rel",
        },
      ],
    };
    const summary = summarizeTransactionBreakdowns([deferred, released]);
    expect(summary.currency).toBeNull();
    expect(summary.netSettlementMinor).toBeNull();
    expect(summary.transactionCount).toBe(1);
  });

  it("derives no profit from deferred or missing finances", () => {
    const deferred = profitFor([sale("DEFERRED")]);
    expect(deferred.skus[0]).toMatchObject({
      cogsMinor: 50005n,
      profitMinor: null,
      reason: "deferred",
    });
    expect(deferred.reason).toBe("deferred");
    expect(deferred.totalProfitMinor).toBeNull();
    // The deferred settlement still gives an estimate, computed exactly like profit.
    expect(deferred.estimatedProfitMinor).toBe(100000n - 52555n - 495n - 6313n);
    expect(profitFor([sale()]).estimatedProfitMinor).toBeNull();

    // A missing seller input still wins: no estimate, and the reason names the input.
    const noCogs = costs();
    const skuA = noCogs.get("SKU-A");
    if (!skuA) throw new Error("expected SKU-A cost");
    noCogs.set("SKU-A", { ...skuA, cogsMinor: null });
    const deferredNoCogs = profitFor([sale("DEFERRED")], noCogs);
    expect(deferredNoCogs.reason).toBe("cogs_not_set");
    expect(deferredNoCogs.estimatedProfitMinor).toBeNull();

    const pending = profitFor([]);
    expect(pending.productChecks[0]?.issue).toBe("No Finances transactions synced yet");
    expect(pending.skus[0]).toMatchObject({
      amazonNetMinor: null,
      cogsMinor: 50005n,
      reason: "pending",
    });
    expect(pending.amazonNetMinor).toBeNull();
    expect(pending.unattributedNetMinor).toBeNull();
    expect(pending.reason).toBe("pending");
    expect(pending.estimatedProfitMinor).toBeNull();
  });

  it("links costs by exact SKU only: never by case, whitespace variant or shared ASIN", () => {
    // Two distinct SKUs on one ASIN (e.g. a pack-of-2 listing and a re-listed SKU) stay separate.
    const sameAsin = { sku: "SF-1-SKY", asin: A.asin };
    const map = costs();
    map.set("sku-a", { ...(map.get("SKU-A") as SkuCostLookup), sku: "sku-a", cogsMinor: 1n });
    const profit = profitFor(
      [
        tx("sale", "Shipment", "RELEASED", 100000n, [
          line("sale", "items/0/ProductCharges", 70000n, A),
          line("sale", "items/1/ProductCharges", 30000n, sameAsin),
        ]),
      ],
      map,
      null,
      [
        { ...A, quantityOrdered: 1 },
        { ...sameAsin, quantityOrdered: 1 },
      ],
    );
    // SKU-A uses its own record (10001), not the lower-case "sku-a" record (1).
    expect(profit.skus[0]).toMatchObject({ sku: "SKU-A", cogsMinor: 10001n });
    // SF-1-SKY shares SKU-A's ASIN but has no cost record of its own: missing, not borrowed.
    expect(profit.skus[1]).toMatchObject({
      sku: "SF-1-SKY",
      cogsMinor: null,
      reason: "cogs_not_set",
    });
    expect(profit.skus[1]?.amazonNetMinor).toBe(30000n);
    expect(profit.productChecks.every((c) => c.issue === null)).toBe(true);
  });

  it("gives cancelled orders without transactions no profit and no pending state", () => {
    const finance = { ...summarizeTransactionBreakdowns([]), status: "not_applicable" as const };
    const profit = computeOrderProfit({
      items: [{ ...A, quantityOrdered: 0 }],
      transactions: [],
      finance,
      skuCosts: costs(),
      returnTreatment: null,
      hasReportedReturn: false,
    });
    expect(profit.reason).toBe("not_applicable");
    expect(profit.skus[0]).toMatchObject({ reason: "not_applicable", profitMinor: null });
    expect(profit.productChecks[0]?.issue).toBe("No Finances transactions (order cancelled)");
  });

  it("reconciles Amazon lines against the transaction total", () => {
    const balanced = reconcileTransaction(sale());
    expect(balanced).toMatchObject({
      itemLinesMinor: 100000n,
      itemDifferenceMinor: 0n,
      summaryLinesMinor: null,
    });
    const off = reconcileTransaction(
      tx("off", "Shipment", "RELEASED", 100001n, [
        line("off", "breakdowns/Sales", 100000n),
        line("off", "items/0/ProductCharges", 99999n, A),
      ]),
    );
    expect(off.summaryDifferenceMinor).toBe(-1n);
    expect(off.itemDifferenceMinor).toBe(-2n);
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
    // Finance rows carry Amazon data only: no SKU cost or profit fields.
    expect(beforeCosts.rows.every((r) => !("costAndProfit" in r))).toBe(true);
    expect(beforeCosts.aggregates.unclassifiedTotals).toEqual([
      { breakdownType: "SyntheticUnknownCharge", amountMinor: -500n, currency: "INR" },
    ]);

    // Catalog lists synced SKUs with null costs initially.
    const catalogBefore = await listSkuCatalog(db);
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
    await upsertSkuCost(db, {
      sku: "STOLE-BG-OS",
      cogsMinor: 15000n,
      packagingMinor: 2000n,
      gstRateBp: 0,
      gstMode: "exclusive",
    });
    await upsertSkuCost(db, {
      sku: "KURTI-RD-L",
      cogsMinor: 30000n,
      packagingMinor: 2500n,
      gstRateBp: 0,
      gstMode: "exclusive",
    });
    await upsertSkuCost(db, {
      sku: "SAREE-SLK-MR",
      cogsMinor: 80000n,
      packagingMinor: 5000n,
      gstRateBp: 0,
      gstMode: "exclusive",
    });

    const afterCosts = await listFinanceOrders(db, { limit: 50, financeStatus: "settled" });
    expect(afterCosts.total).toBe(3);
    // SKU costs do not change any Finance (Amazon) total.
    expect((await listFinanceOrders(db, { limit: 50 })).aggregates).toEqual(beforeCosts.aggregates);
    expect(afterCosts.aggregates.deferredNetMinor).toBe(137660n);

    // Order finance detail for 408-1000002-2222222.
    const row2 = afterCosts.rows.find((r) => r.amazonOrderId === "408-1000002-2222222");
    if (!row2) throw new Error("expected order 2");
    const detailOrder = await getOrderDetail(db, row2.id, account.id);
    if (!detailOrder) throw new Error("expected detail order");
    const detailFin = await getOrderFinanceDetail(
      db,
      detailOrder.sellerAccountId,
      detailOrder.amazonOrderId,
      detailOrder.items,
      detailOrder.fulfillmentStatus,
    );
    expect(detailFin.profit.totalCogsMinor).toBe(60000n);
    expect(detailFin.profit.totalPackingMinor).toBe(5000n);
    expect(detailFin.profit.totalProfitMinor).toBeNull();
    expect(detailFin.profit.reason).toBe("deferred");
    // The fixture ProductContext has no ASIN: flagged, never silently matched.
    expect(detailFin.profit.productChecks[0]?.issue).toBe("ASIN missing in Finances");
    expect(detailFin.reconciliations.every((r) => r.itemDifferenceMinor === 0n)).toBe(true);
    expect(await listFinancesSyncStatus(db)).toHaveLength(1);

    // Cancelled orders with no transactions are not_applicable on the Finance list AND the order
    // page (never "pending"), even when a SKU cost exists for their items.
    const allOrders = await listFinanceOrders(db, { limit: 50 });
    const cancelledRow = allOrders.rows.find((r) => r.amazonOrderId === "408-1000004-4444444");
    expect(cancelledRow?.finance.status).toBe("not_applicable");
    const cancelledOrder = await getOrderDetail(db, cancelledRow?.id ?? "", account.id);
    if (!cancelledOrder) throw new Error("expected cancelled order");
    for (const item of cancelledOrder.items) {
      if (item.sku) {
        await upsertSkuCost(db, {
          sku: item.sku,
          cogsMinor: 10000n,
          packagingMinor: 1000n,
          gstRateBp: 0,
          gstMode: "exclusive",
        });
      }
    }
    const cancelledDetail = await getOrderFinanceDetail(
      db,
      cancelledOrder.sellerAccountId,
      cancelledOrder.amazonOrderId,
      cancelledOrder.items,
      cancelledOrder.fulfillmentStatus,
    );
    expect(cancelledDetail.summary.status).toBe("not_applicable");
    expect(cancelledDetail.profit.reason).toBe("not_applicable");
    expect(cancelledDetail.profit.totalProfitMinor).toBeNull();
    expect(cancelledDetail.profit.skus.every((r) => r.reason === "not_applicable")).toBe(true);
    expect(cancelledDetail.profit.productChecks[0]?.issue).toBe(
      "No Finances transactions (order cancelled)",
    );
  });

  it("derives posted profit, keeps SKU costs and Amazon transactions independent", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "My store");
    for (const order of ORDER_FIXTURES) {
      await saveOrder(db, account.id, order);
    }
    // Synthetic RELEASED (posted) copies of the DEFERRED fixtures, with the order item's ASIN
    // added to each ProductContext so the Orders and Finances products agree.
    const asinBySku = new Map(
      ORDER_FIXTURES.flatMap((o) => o.orderItems ?? []).map((i) => [
        i.product?.sellerSku,
        i.product?.asin,
      ]),
    );
    const released = (orderId: string) =>
      fixtureTxs(orderId).map((tx) => ({
        ...tx,
        transactionStatus: "RELEASED",
        items: tx.items?.map((item) => ({
          ...item,
          contexts: item.contexts?.map((c) =>
            typeof c.sku === "string" && asinBySku.has(c.sku)
              ? { ...c, asin: asinBySku.get(c.sku) }
              : c,
          ),
        })),
      }));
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
    // Orders 0002 and 0003 have Refund transactions: costs count only once marked.
    await setOrderCostTreatment(db, account.id, "408-1000002-2222222", "lost");
    await setOrderCostTreatment(db, account.id, "408-1000003-3333333", "lost");

    // Profit is derived per order (order page), from the same data the worker saved.
    const orderIds = new Map(
      (await listFinanceOrders(db, { limit: 50 })).rows.map((r) => [r.amazonOrderId, r.id]),
    );
    const profitOf = async (amazonOrderId: string) => {
      const detail = await getOrderDetail(db, orderIds.get(amazonOrderId) ?? "", account.id);
      if (!detail) throw new Error(`expected order ${amazonOrderId}`);
      return (
        await getOrderFinanceDetail(
          db,
          account.id,
          amazonOrderId,
          detail.items,
          detail.fulfillmentStatus,
        )
      ).profit;
    };
    const totalProfit = async () => {
      let total = 0n;
      for (const id of settledIds) {
        const profit = (await profitOf(id)).totalProfitMinor;
        if (profit === null) return null;
        total += profit;
      }
      return total;
    };

    const before = await listFinanceOrders(db, { limit: 50 });
    expect(before.aggregates.postedOrdersCount).toBe(3);
    expect(before.aggregates.deferredOrdersCount).toBe(0);
    expect(before.aggregates.deferredNetMinor).toBeNull();
    expect(before.aggregates.netSettlementMinor).toBe(137660n);
    for (const id of settledIds) {
      expect((await profitOf(id)).reason).toBe("cogs_not_set");
    }

    const txsBefore = await Promise.all(
      settledIds.map((id) => listOrderFinTransactions(db, account.id, id)),
    );
    const rawBefore = await db.select().from(rawPayloads);
    expect(rawBefore.length).toBeGreaterThan(0);

    // Two of three SKUs costed: the uncosted order has no profit, never a partial one.
    await upsertSkuCost(db, {
      sku: "STOLE-BG-OS",
      cogsMinor: 15000n,
      packagingMinor: 2000n,
      gstRateBp: 0,
      gstMode: "exclusive",
    });
    await upsertSkuCost(db, {
      sku: "KURTI-RD-L",
      cogsMinor: 30000n,
      packagingMinor: 2500n,
      gstRateBp: 0,
      gstMode: "exclusive",
    });
    expect((await profitOf("408-1000003-3333333")).reason).toBe("cogs_not_set");
    expect(await totalProfit()).toBeNull();

    await upsertSkuCost(db, {
      sku: "SAREE-SLK-MR",
      cogsMinor: 80000n,
      packagingMinor: 5000n,
      gstRateBp: 0,
      gstMode: "exclusive",
    });
    // Total cost = 2*(15000+2000) + 2*(30000+2500) + 1*(80000+5000) = 184000n
    // Net profit = 137660 - 184000 = -46340n
    expect(await totalProfit()).toBe(-46340n);
    expect(await profitOf("408-1000002-2222222")).toMatchObject({
      totalCogsMinor: 60000n,
      totalPackingMinor: 5000n,
      totalProfitMinor: 13376n,
    });
    // Amazon (Finance page) totals are unchanged by SKU costs.
    const after = await listFinanceOrders(db, { limit: 50 });
    expect(after.aggregates).toEqual(before.aggregates);

    // SKU cost edits leave Amazon transactions and their raw payloads untouched.
    const txsAfter = await Promise.all(
      settledIds.map((id) => listOrderFinTransactions(db, account.id, id)),
    );
    expect(txsAfter).toEqual(txsBefore);
    expect(await db.select().from(rawPayloads)).toEqual(rawBefore);

    // Re-running the finances save (as the sync does) leaves SKU costs untouched.
    const costsBefore = (await listSkuCatalog(db)).rows;
    await syncFinances();
    expect((await listSkuCatalog(db)).rows).toEqual(costsBefore);
    expect(await totalProfit()).toBe(-46340n);

    // Marking order 0003 recovered drops its 85000 cost; clearing the mark withholds profit.
    await setOrderCostTreatment(db, account.id, "408-1000003-3333333", "recovered");
    expect(await totalProfit()).toBe(-46340n + 85000n);
    await setOrderCostTreatment(db, account.id, "408-1000003-3333333", null);
    expect((await profitOf("408-1000003-3333333")).reason).toBe("return_unmarked");
    expect(await totalProfit()).toBeNull();
    await expect(
      setOrderCostTreatment(db, account.id, "408-0000000-0000000", "lost"),
    ).rejects.toBeInstanceOf(OrderNotFoundError);

    // Partial SKU cost saves (the SKU costs tab omits GST) keep the saved GST inputs.
    await upsertSkuCost(db, { sku: "KURTI-RD-L", cogsMinor: 30000n, packagingMinor: 2500n });
    const kurti = (await listSkuCatalog(db)).rows.find((r) => r.sku === "KURTI-RD-L");
    expect(kurti).toMatchObject({ gstRateBp: 0, gstMode: "exclusive" });
    await expect(
      upsertSkuCost(db, { sku: "KURTI-RD-L", cogsMinor: 1n, packagingMinor: 1n, gstRateBp: 10001 }),
    ).rejects.toThrow(/GST/);
  });
});
