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
  type ItemCostTreatment,
  type ReportedReturn,
  type SkuCostLookup,
} from "../index.ts";
import {
  activeFinTransactions,
  costVersionsAt,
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
  // ProductCharges with its Tax sibling, as in every real stored payload. Zero output GST keeps the
  // SKU/return tests below independent of the GST terms, which have their own tests.
  const charge = (
    txId: string,
    index: number,
    amountMinor: bigint,
    product: { sku?: string | null; asin?: string | null },
  ) => [
    line(txId, `items/${index}/ProductCharges`, amountMinor, product),
    line(txId, `items/${index}/Tax`, 0n, product),
  ];
  const sale = (status = "RELEASED") =>
    tx("sale", "Shipment", status, 100000n, [
      ...charge("sale", 0, 70000n, A),
      ...charge("sale", 1, 30000n, B),
    ]);
  const fee = () => {
    const root = line("fee", "items/0/AmazonFees", -5000n);
    const closing = line("fee", "items/0/AmazonFees/FixedClosingFee", -5000n, {}, root.id);
    return tx("fee", "ServiceFee", "RELEASED", -5000n, [
      root,
      closing,
      line("fee", "items/0/AmazonFees/FixedClosingFee/Base", -5000n, {}, closing.id),
      line("fee", "items/0/AmazonFees/FixedClosingFee/Tax", 0n, {}, closing.id),
    ]);
  };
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
    returns: ReportedReturn[] = [],
    itemTreatments: Map<string, ItemCostTreatment> = new Map(),
  ) {
    const finance = summarizeTransactionBreakdowns(transactions);
    return computeOrderProfit({
      items: orderItems,
      transactions,
      finance,
      skuCosts,
      returnTreatment,
      returns,
      itemTreatments,
    });
  }

  it("computes per-SKU profit over every item line and quantity, with GST by mode", () => {
    const profit = profitFor([sale(), fee()]);
    expect(profit.reason).toBeNull();
    expect(profit.productChecks.every((c) => c.issue === null)).toBe(true);
    // SKU-A: qty 3 + 2 = 5. COGS 5 * 10001 = 50005, packing 5 * 99 = 495, GST exclusive 12.5% of
    // 50500 = 6312.5 -> 6313 (half up, once per SKU). Output GST 0, so net GST payable = -6313
    // (input credit): profit 70000 - 50005 - 495 - 6313 + 6313 = 19500.
    expect(profit.skus[0]).toMatchObject({
      sku: "SKU-A",
      quantity: 5,
      amazonNetMinor: 70000n,
      cogsMinor: 50005n,
      packingMinor: 495n,
      gstMinor: 6313n,
      gstIncludedMinor: null,
      netGstPayableMinor: -6313n,
      tcsMinor: 0n,
      profitMinor: 19500n,
      reason: null,
    });
    // SKU-B inclusive 5%: 2550 * 5 / 105 = 121.43 -> 121 included, credited: 30000 - 2550 + 121.
    expect(profit.skus[1]).toMatchObject({
      sku: "SKU-B",
      quantity: 1,
      gstMinor: 0n,
      gstIncludedMinor: 121n,
      netGstPayableMinor: -121n,
      profitMinor: 27571n,
    });
    expect(profit.unattributedNetMinor).toBe(-5000n);
    expect(profit.amazonNetMinor).toBe(95000n);
    // 95000 - (50005 + 2550) - 495 - 6313 - (0 - 6434) = 42071 = 19500 + 27571 - 5000.
    expect(profit.netGstPayableMinor).toBe(-6434n);
    expect(profit.totalProfitMinor).toBe(42071n);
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
    expect(missing.skus[0]?.profitMinor).toBe(19500n);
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

    // A missing SKU is missing item data too, never matched to another SKU's cost (UT-18).
    const noSku = profitFor([sale(), fee()], costs(), null, [
      { ...A, sku: null, quantityOrdered: 1 },
    ]);
    expect(noSku.skus[0]).toMatchObject({
      sku: null,
      reason: "missing_item_data",
      profitMinor: null,
    });
    expect(noSku.totalProfitMinor).toBeNull();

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
      ...charge("sale", 0, 70000n, { sku: "SKU-A", asin: "B0OTHER0001" }),
      ...charge("sale", 1, 30000n, B),
      ...charge("sale", 2, 0n, { sku: "SKU-Z", asin: "B0TESTZ0001" }),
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
    expect(profit.skus[1]?.profitMinor).toBe(27571n);
    expect(profit.totalProfitMinor).toBeNull();
    expect(profit.reason).toBe("sku_mismatch");

    const noFinanceAsin = profitFor(
      [tx("sale", "Shipment", "RELEASED", 70000n, charge("sale", 0, 70000n, { sku: "SKU-A" }))],
      costs(),
      null,
      [{ ...A, quantityOrdered: 1 }],
    );
    expect(noFinanceAsin.productChecks[0]?.issue).toBe("ASIN missing in Finances");
    expect(noFinanceAsin.skus[0]?.reason).toBe("sku_mismatch");
  });

  it("accepts an ASIN-only fee line for an ordered ASIN, and flags one for another ASIN", () => {
    const asinOnlyFee = (asin: string) => {
      const root = line("fee", "items/0/AmazonFees", -5000n, { asin });
      const postage = line("fee", "items/0/AmazonFees/MFNPostageFee", -5000n, { asin }, root.id);
      return tx("fee", "ServiceFee", "RELEASED", -5000n, [
        root,
        postage,
        line("fee", "items/0/AmazonFees/MFNPostageFee/Base", -5000n, { asin }, postage.id),
        line("fee", "items/0/AmazonFees/MFNPostageFee/Tax", 0n, { asin }, postage.id),
      ]);
    };

    const own = profitFor([sale(), asinOnlyFee(A.asin)]);
    expect(own.productChecks.every((c) => c.issue === null)).toBe(true);
    expect(own.reason).toBeNull();
    // Same money as the SKU-less fee: per-SKU profit excludes it, the order total includes it.
    const reference = profitFor([sale(), fee()]);
    expect(own.unattributedNetMinor).toBe(-5000n);
    expect(own.totalProfitMinor).toBe(reference.totalProfitMinor);

    const other = profitFor([sale(), asinOnlyFee("B0OTHER0001")]);
    expect(other.productChecks.at(-1)).toMatchObject({
      financeSku: null,
      financeAsin: "B0OTHER0001",
      issue: "Not in Orders API items",
    });
    expect(other.reason).toBe("sku_mismatch");
    expect(other.totalProfitMinor).toBeNull();
  });

  it("needs the seller's mark on returned orders and keeps sale and refund separate", () => {
    const refund = tx("refund", "Refund", "RELEASED", -60000n, charge("refund", 0, -60000n, A));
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
    expect(lost.skus[0]?.profitMinor).toBe(10000n - 50005n - 495n - 6313n + 6313n);
    expect(lost.totalProfitMinor).toBe(40000n - 52555n - 495n - 6313n + 6313n + 121n);
  });

  it("treats a return in the returns reports as returned before the refund posts", () => {
    // The report counts all 5 units of SKU-A (both item lines); SKU-B was kept.
    const reported = [{ sku: "SKU-A", quantity: 5 }];
    const unmarked = profitFor([sale()], costs(), null, items, reported);
    expect(unmarked.isReturned).toBe(true);
    expect(unmarked.reason).toBe("return_unmarked");
    expect(unmarked.totalProfitMinor).toBeNull();

    // Without a report row and without a Refund, the same sale is a normal sale.
    expect(profitFor([sale()], costs(), "lost").isReturned).toBe(false);

    // Recovered: only the kept SKU-B unit is charged (COGS 2550, inclusive GST adds nothing).
    expect(profitFor([sale()], costs(), "recovered", items, reported).totalProfitMinor).toBe(
      100000n - 2550n + 121n,
    );
    expect(profitFor([sale()], costs(), "lost", items, reported).totalProfitMinor).toBe(
      100000n - 52555n - 495n - 6313n + 6313n + 121n,
    );
  });

  it("drops a deferred row only when it is explicitly linked to a present release", () => {
    const withLinks = (
      t: FinTransactionWithBreakdowns,
      links: { relatedIdentifierName: string; relatedIdentifierValue: string }[],
    ): FinTransactionWithBreakdowns => ({ ...t, relatedIdentifiers: links });
    const deferredSale = sale("DEFERRED_RELEASED");
    const releasedRefund = tx(
      "refund",
      "Refund",
      "RELEASED",
      -60000n,
      charge("refund", 0, -60000n, A),
    );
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

    // Linked from the deferred row to a present release: dropped once.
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
    // Only RELEASE_TRANSACTION_ID on the deferred row counts: a back-link alone keeps it.
    expect(supersededFinTransactionIds([deferredSale, backward]).size).toBe(0);
    expect(summarizeTransactionBreakdowns([forward, releasedSale]).netSettlementMinor).toBe(
      100000n,
    );
  });

  it("keeps a DEFERRED_RELEASED sale in profit when no linked release is present", () => {
    // The refund is RELEASED but is not the sale's release: the sale must still count.
    const refund = tx("refund", "Refund", "RELEASED", -60000n, charge("refund", 0, -60000n, A));
    const unlinked = profitFor([sale("DEFERRED_RELEASED"), refund], costs(), "lost");
    expect(unlinked.netByTransactionType).toEqual([
      { breakdownType: "Refund", amountMinor: -60000n, currency: "INR" },
      { breakdownType: "Shipment", amountMinor: 100000n, currency: "INR" },
    ]);
    expect(unlinked.amazonNetMinor).toBe(40000n);
    expect(unlinked.totalProfitMinor).toBe(40000n - 52555n - 495n - 6313n + 6313n + 121n);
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

  it("attributes SKU-less item lines to the only SKU, so SKU and order profit agree", () => {
    const one = [{ ...A, orderItemId: "i-1", quantityOrdered: 1 }];
    const sale1 = tx("sale1", "Shipment", "RELEASED", 70000n, charge("sale1", 0, 70000n, A));
    // A ServiceFee posting whose item line has no ProductContext SKU (e.g. MFNPostageFee).
    const postage = tx("postage", "ServiceFee", "RELEASED", -8850n, [
      line("postage", "items/0/MFNPostageFee", -8850n),
    ]);
    const profit = profitFor([sale1, postage], costs(), null, one);
    expect(profit.unattributedNetMinor).toBeNull();
    expect(profit.skus[0]?.amazonNetMinor).toBe(70000n - 8850n);
    expect(profit.skus[0]?.profitMinor).toBe(profit.totalProfitMinor);
    // 12.5% of 10100 = 1262.5 -> 1263 paid on top, then credited (no output GST).
    expect(profit.totalProfitMinor).toBe(70000n - 8850n - 10001n - 99n - 1263n + 1263n);
  });

  it("keeps SKU-less lines as order-level charges on a multi-SKU order", () => {
    const postage = tx("postage", "ServiceFee", "RELEASED", -8850n, [
      line("postage", "items/0/MFNPostageFee", -8850n),
    ]);
    const profit = profitFor([sale(), postage]);
    expect(profit.unattributedNetMinor).toBe(-8850n);
    // Per-SKU profit excludes the order-level charge; the order total includes it.
    const perSku = profit.skus.reduce((sum, row) => sum + (row.profitMinor ?? 0n), 0n);
    expect(profit.totalProfitMinor).toBe(perSku - 8850n);
  });

  it("charges kept units plus lost returned units on a partial return", () => {
    const three = [{ ...A, amazonOrderItemId: "OI-A", quantityOrdered: 3 }];
    const sale3 = tx("sale3", "Shipment", "RELEASED", 70000n, charge("sale3", 0, 70000n, A));
    const oneBack = [{ sku: "SKU-A", quantity: 1 }];
    // 3 ordered, 1 returned: recovered charges the 2 kept units, lost charges all 3.
    const recovered = profitFor([sale3], costs(), "recovered", three, oneBack);
    expect(recovered.itemReturns[0]).toMatchObject({
      reportedQuantity: 1,
      returnedQuantity: 1,
      chargedQuantity: 2,
      needsMark: false,
    });
    expect(recovered.skus[0]?.cogsMinor).toBe(2n * 10001n);
    expect(profitFor([sale3], costs(), "lost", three, oneBack).skus[0]?.cogsMinor).toBe(
      3n * 10001n,
    );

    // The item's own mark wins over the order-level mark.
    const itemLost = new Map([["OI-A", { treatment: "lost" as const, returnedQuantity: null }]]);
    expect(
      profitFor([sale3], costs(), "recovered", three, oneBack, itemLost).skus[0]?.cogsMinor,
    ).toBe(3n * 10001n);

    // No mark at all: profit waits for one, and costs stay unknown.
    const unmarked = profitFor([sale3], costs(), null, three, oneBack);
    expect(unmarked.reason).toBe("return_unmarked");
    expect(unmarked.skus[0]?.cogsMinor).toBeNull();
  });

  it("needs the seller's returned count when no report gives one", () => {
    const three = [{ ...A, amazonOrderItemId: "OI-A", quantityOrdered: 3 }];
    const sale3 = tx("sale3", "Shipment", "RELEASED", 70000n, charge("sale3", 0, 70000n, A));
    const refund = tx("refund", "Refund", "RELEASED", -20000n, charge("refund", 0, -20000n, A));
    // A Refund only: an item mark without a count still waits.
    const markOnly = new Map([
      ["OI-A", { treatment: "recovered" as const, returnedQuantity: null }],
    ]);
    expect(
      profitFor([sale3, refund], costs(), null, three, [], markOnly).itemReturns[0],
    ).toMatchObject({ returnedQuantity: null, needsMark: true });
    // The seller counts 1 returned unit: 2 kept units are charged.
    const counted = new Map([["OI-A", { treatment: "recovered" as const, returnedQuantity: 1 }]]);
    const profit = profitFor([sale3, refund], costs(), null, three, [], counted);
    expect(profit.itemReturns[0]?.chargedQuantity).toBe(2);
    expect(profit.reason).toBeNull();
    // A report row without a quantity is just as unknown.
    expect(
      profitFor([sale3], costs(), null, three, [{ sku: "SKU-A", quantity: null }]).itemReturns[0]
        ?.needsMark,
    ).toBe(true);
  });

  it("uses the cost version in force at the purchase date, else the first version", () => {
    const version = (cogsMinor: bigint, effectiveFrom: string) => ({
      sku: "SKU-A",
      cogsMinor,
      packagingMinor: 0n,
      gstRateBp: 0,
      gstMode: "exclusive",
      currency: "INR",
      effectiveFrom: new Date(effectiveFrom),
    });
    const versions = [version(100n, "2026-11-10T00:00:00Z"), version(200n, "2026-11-20T00:00:00Z")];
    const at = (iso: string | null) =>
      costVersionsAt(versions, iso === null ? null : new Date(iso)).get("SKU-A")?.cogsMinor;
    expect(at("2026-11-01T00:00:00Z")).toBe(100n);
    expect(at("2026-11-15T00:00:00Z")).toBe(100n);
    expect(at("2026-11-20T00:00:00Z")).toBe(200n);
    expect(at("2026-11-25T00:00:00Z")).toBe(200n);
    expect(at(null)).toBe(200n);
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
    expect(deferred.estimatedProfitMinor).toBe(100000n - 52555n - 495n - 6313n + 6313n + 121n);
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
      returns: [],
    });
    expect(profit.reason).toBe("not_applicable");
    expect(profit.skus[0]).toMatchObject({ reason: "not_applicable", profitMinor: null });
    expect(profit.productChecks[0]?.issue).toBe("No Finances transactions (order cancelled)");
  });

  // GST-correct profit. Synthetic amounts; shapes copied from real stored payloads (items/ tree,
  // each fee with Base and Tax children, MFNPostageFee Tax sometimes split into an IGST child).
  const STOLE = { sku: "STOLE-BG-OS", asin: "B0TESTS0001" };
  function feeTree(
    txId: string,
    prefix: string,
    name: string,
    base: bigint,
    tax: bigint | null,
    product: { sku?: string | null; asin?: string | null } = {},
    igstSplit = false,
  ): Line[] {
    const root = line(txId, `${prefix}/AmazonFees`, base + (tax ?? 0n), product);
    const feeLine = line(txId, `${prefix}/AmazonFees/${name}`, base + (tax ?? 0n), {}, root.id);
    const lines = [root, feeLine, line(txId, `${feeLine.path}/Base`, base, {}, feeLine.id)];
    if (tax !== null) {
      const taxLine = line(txId, `${feeLine.path}/Tax`, tax, {}, feeLine.id);
      lines.push(taxLine);
      if (igstSplit) lines.push(line(txId, `${taxLine.path}/IGST`, tax, {}, taxLine.id));
    }
    return lines;
  }
  function stoleSale(
    status: string,
    principal: bigint,
    tax: bigint,
    tcs: bigint | null,
    product: { sku?: string | null; asin?: string | null } = STOLE,
  ) {
    const lines = [
      line("w-sale", "items/0/ProductCharges", principal, product),
      line("w-sale", "items/0/Tax", tax, product),
      ...(tcs === null ? [] : [line("w-sale", "items/0/TaxCollectedAtSource", tcs, product)]),
      ...feeTree("w-sale", "items/0", "FixedClosingFee", -4800n, -864n, product),
    ];
    return tx("w-sale", "Shipment", status, principal + tax + (tcs ?? 0n) - 5664n, lines);
  }
  // MFNPostageFee arrives as its own ServiceFee transaction with no SKU (real data).
  const postage = (status = "RELEASED", id = "w-post") =>
    tx(
      id,
      "ServiceFee",
      status,
      -8850n,
      feeTree(id, "items/0", "MFNPostageFee", -7500n, -1350n, {}, true),
    );
  const stoleCost = (cogsMinor: bigint, gstMode: "exclusive" | "inclusive", gstRateBp = 1800) =>
    new Map<string, SkuCostLookup>([
      [
        "STOLE-BG-OS",
        { sku: "STOLE-BG-OS", cogsMinor, packagingMinor: 0n, gstRateBp, gstMode, currency: "INR" },
      ],
    ]);
  const stoleItems = (quantity: number): OrderCostItemInput[] => [
    { ...STOLE, quantityOrdered: quantity },
  ];
  const w1 = (status = "RELEASED") => [stoleSale(status, 67627n, 12173n, -338n), postage(status)];

  it("W1 exclusive: net GST payable 1112 and TCS kept out of profit (UT-01, UT-02, UT-05)", () => {
    const profit = profitFor(w1(), stoleCost(24576n, "exclusive"), null, stoleItems(2));
    expect(profit.amazonNetMinor).toBe(64948n);
    // Purchase GST 49152 * 18% = 8847.36 -> 8847; fee GST -864 - 1350 (IGST child counted once).
    // Net GST payable = 12173 - 2214 - 8847 = 1112.
    expect(profit.totalGstMinor).toBe(8847n);
    expect(profit.netGstPayableMinor).toBe(1112n);
    expect(profit.tcsMinor).toBe(-338n);
    // 64948 - 49152 - 8847 - 1112 + 338 = 6175 (5837 if TCS were a cost).
    expect(profit.totalProfitMinor).toBe(6175n);
    expect((profit.totalProfitMinor ?? 0n) + (profit.tcsMinor ?? 0n)).toBe(5837n);
    expect(profit.skus[0]?.profitMinor).toBe(6175n);
    // Old formula 64948 - 49152 - 8847 = 6949: new = old - net GST payable + TCS add-back.
    expect(profit.totalProfitMinor).toBe(6949n - 1112n + 338n);
  });

  it("W2 inclusive: same order at a 290.00 GST-inclusive cost differs by at most 1 paisa (UT-03)", () => {
    const inclusive = profitFor(w1(), stoleCost(29000n, "inclusive"), null, stoleItems(2));
    // Included GST 58000 * 1800 / 11800 = 8847.46 -> 8847; net GST 1112; 64948 - 58000 - 1112 + 338.
    expect(inclusive.skus[0]?.gstIncludedMinor).toBe(8847n);
    expect(inclusive.netGstPayableMinor).toBe(1112n);
    expect(inclusive.totalProfitMinor).toBe(6174n);
    const exclusive = profitFor(w1(), stoleCost(24576n, "exclusive"), null, stoleItems(2));
    const diff = (exclusive.totalProfitMinor ?? 0n) - (inclusive.totalProfitMinor ?? 0n);
    expect(diff >= -1n && diff <= 1n).toBe(true);
  });

  it("W3 and W4: two prices on the same cost, with an accrual cross-check (UT-04, UT-06)", () => {
    const one = (principal: bigint, tax: bigint) =>
      profitFor(
        [stoleSale("RELEASED", principal, tax, null), postage()],
        stoleCost(29000n, "inclusive"),
        null,
        stoleItems(1),
      );
    // W3: settlement 40174 + 7231 - 14514 = 32891; net GST 7231 - 4424 - 2214 = 593.
    const w3 = one(40174n, 7231n);
    expect(w3.amazonNetMinor).toBe(32891n);
    expect(w3.netGstPayableMinor).toBe(593n);
    expect(w3.totalProfitMinor).toBe(3298n);
    // W4: settlement 54900 - 14514 = 40386; net GST 8375 - 4424 - 2214 = 1737.
    const w4 = one(46525n, 8375n);
    expect(w4.netGstPayableMinor).toBe(1737n);
    expect(w4.totalProfitMinor).toBe(9649n);
    // Accrual: revenue ex-GST - COGS ex-GST - fees ex-GST, within one paisa (one rounded term).
    for (const [result, revenue] of [
      [w3, 40174n],
      [w4, 46525n],
    ] as const) {
      const accrual = revenue - (29000n - 4424n) - 12300n;
      const gap = (result.totalProfitMinor ?? 0n) - accrual;
      expect(gap >= -1n && gap <= 1n).toBe(true);
    }
    const w1Profit = profitFor(w1(), stoleCost(24576n, "exclusive"), null, stoleItems(2));
    expect(w1Profit.totalProfitMinor).toBe(67627n - 49152n - 12300n);
  });

  it("reads fee GST only from the items/ copy, never the duplicate breakdowns/ tree", () => {
    const [sale1, post] = w1();
    if (!sale1 || !post) throw new Error("expected W1 transactions");
    const duplicated = {
      ...sale1,
      breakdownLines: [
        ...sale1.breakdownLines,
        line("w-sale", "breakdowns/Sales", 79800n),
        ...feeTree("w-sale", "breakdowns/Expenses", "FixedClosingFee", -4800n, -864n),
      ],
    };
    const profit = profitFor(
      [duplicated, post],
      stoleCost(24576n, "exclusive"),
      null,
      stoleItems(2),
    );
    expect(profit.netGstPayableMinor).toBe(1112n);
    expect(profit.totalProfitMinor).toBe(6175n);
  });

  it("keeps profit null when Amazon's GST lines are missing, never zero (UT-07, UT-08)", () => {
    const cost = stoleCost(24576n, "exclusive");
    const noTax = stoleSale("RELEASED", 67627n, 0n, -338n);
    noTax.breakdownLines = noTax.breakdownLines.filter(
      (l) => l.breakdownType !== "Tax" || l.parentId !== null,
    );
    const noTaxProfit = profitFor([noTax, postage()], cost, null, stoleItems(2));
    expect(noTaxProfit).toMatchObject({
      reason: "tax_lines_missing",
      totalProfitMinor: null,
      netGstPayableMinor: null,
      estimatedProfitMinor: null,
    });
    expect(noTaxProfit.skus[0]).toMatchObject({ reason: "tax_lines_missing", profitMinor: null });

    // A fee without its Tax child: no 18/118 estimate, profit null.
    const untaxedFee = tx(
      "w-post",
      "ServiceFee",
      "RELEASED",
      -8850n,
      feeTree("w-post", "items/0", "MFNPostageFee", -8850n, null),
    );
    const feeProfit = profitFor(
      [stoleSale("DEFERRED", 67627n, 12173n, -338n), untaxedFee],
      cost,
      null,
      stoleItems(2),
    );
    expect(feeProfit.reason).toBe("tax_lines_missing");
    expect(feeProfit.estimatedProfitMinor).toBeNull();

    // A non-zero transaction with no item lines cannot show its GST either.
    const bare = tx("bare", "ServiceFee", "RELEASED", -100n, [
      line("bare", "breakdowns/Expenses", -100n),
    ]);
    expect(profitFor([...w1(), bare], cost, null, stoleItems(2)).reason).toBe("tax_lines_missing");
    // A zero-value Shipment with no item lines (seen in real data) carries no GST: not flagged.
    const empty = tx("empty", "Shipment", "RELEASED", 0n, [
      line("empty", "breakdowns/Sales", 0n),
      line("empty", "breakdowns/Expenses", 0n),
    ]);
    expect(profitFor([...w1(), empty], cost, null, stoleItems(2)).totalProfitMinor).toBe(6175n);
  });

  it("handles a 0% GST rate and input credit above output GST without flooring (UT-09, UT-10)", () => {
    const zero = profitFor(w1(), stoleCost(24576n, "exclusive", 0), null, stoleItems(2));
    expect(zero.totalGstMinor).toBe(0n);
    expect(zero.netGstPayableMinor).toBe(12173n - 2214n);

    // Output GST 1000, fee GST 2214, purchase GST 8847: net -10061, carried forward, not floored.
    const credit = profitFor(
      [stoleSale("RELEASED", 67627n, 1000n, -338n), postage()],
      stoleCost(24576n, "exclusive"),
      null,
      stoleItems(2),
    );
    expect(credit.netGstPayableMinor).toBe(1000n - 2214n - 8847n);
    expect(credit.totalProfitMinor).toBe(
      (credit.amazonNetMinor ?? 0n) - 49152n - 8847n - (1000n - 2214n - 8847n) + 338n,
    );
  });

  it("estimates a deferred order with the same formula and never posts it (UT-13)", () => {
    const deferred = profitFor(w1("DEFERRED"), stoleCost(24576n, "exclusive"), null, stoleItems(2));
    expect(deferred.reason).toBe("deferred");
    expect(deferred.totalProfitMinor).toBeNull();
    expect(deferred.estimatedProfitMinor).toBe(6175n);
  });

  it("reverses output GST, fee GST and TCS on a full refund (real refund shape, UT-16)", () => {
    // Refund: product and Tax reversed, TCS positive, the closing fee refunded with a positive Tax.
    const refund = tx("w-rfnd", "Refund", "RELEASED", -67627n - 12173n + 338n + 5664n, [
      line("w-rfnd", "items/0/ProductCharges", -67627n, STOLE),
      line("w-rfnd", "items/0/Tax", -12173n, STOLE),
      line("w-rfnd", "items/0/TaxCollectedAtSource", 338n, STOLE),
      ...feeTree("w-rfnd", "items/0", "FixedClosingFee", 4800n, 864n, STOLE),
    ]);
    const profit = profitFor(
      [...w1(), refund],
      stoleCost(24576n, "exclusive"),
      "recovered",
      stoleItems(2),
      [{ sku: "STOLE-BG-OS", quantity: 2 }],
    );
    // Sale Tax + refund Tax = 0, TCS nets to 0, recovered units charge no cost. Only the postage
    // remains: settlement -8850, its GST -1350 is an input credit, so profit = -7500 (ex-GST).
    expect(profit.amazonNetMinor).toBe(-8850n);
    expect(profit.totalCogsMinor).toBe(0n);
    expect(profit.tcsMinor).toBe(0n);
    expect(profit.netGstPayableMinor).toBe(-1350n);
    expect(profit.totalProfitMinor).toBe(-7500n);
  });

  it("keeps order-level fee GST out of SKU rows and reconciles the order total (multi-SKU)", () => {
    const S2 = { sku: "SKU-TWO", asin: "B0TESTT0001" };
    const sale2 = tx("m-sale", "Shipment", "RELEASED", 0n, [
      line("m-sale", "items/0/ProductCharges", 67627n, STOLE),
      line("m-sale", "items/0/Tax", 12173n, STOLE),
      line("m-sale", "items/0/TaxCollectedAtSource", -338n, STOLE),
      ...feeTree("m-sale", "items/0", "FixedClosingFee", -4800n, -864n, STOLE),
      line("m-sale", "items/1/ProductCharges", 20000n, S2),
      line("m-sale", "items/1/Tax", 1000n, S2),
      ...feeTree("m-sale", "items/1", "FixedClosingFee", -2000n, -360n, S2),
    ]);
    sale2.totalAmountMinor = sale2.breakdownLines
      .filter((l) => l.parentId === null)
      .reduce((sum, l) => sum + l.amountMinor, 0n);
    const cost = stoleCost(24576n, "exclusive");
    cost.set("SKU-TWO", {
      sku: "SKU-TWO",
      cogsMinor: 10000n,
      packagingMinor: 0n,
      gstRateBp: 500,
      gstMode: "exclusive",
      currency: "INR",
    });
    const profit = profitFor([sale2, postage()], cost, null, [
      { ...STOLE, quantityOrdered: 2 },
      { ...S2, quantityOrdered: 1 },
    ]);
    // Per SKU: each SKU's own Tax and fee Tax only; the postage (no SKU) is order-level.
    expect(profit.skus[0]?.netGstPayableMinor).toBe(12173n - 864n - 8847n);
    expect(profit.skus[1]?.netGstPayableMinor).toBe(1000n - 360n - 500n);
    expect(profit.unattributedNetMinor).toBe(-8850n);
    expect(profit.netGstPayableMinor).toBe(
      (profit.skus[0]?.netGstPayableMinor ?? 0n) +
        (profit.skus[1]?.netGstPayableMinor ?? 0n) -
        1350n,
    );
    // Order total = SKU profits + the order-level net with its fee GST credited (-8850 + 1350).
    const perSku = profit.skus.reduce((sum, row) => sum + (row.profitMinor ?? 0n), 0n);
    expect(profit.totalProfitMinor).toBe(perSku - 8850n + 1350n);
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
    // A Refund with no returns-report row: the returned count is unknown, so costs wait for a mark.
    expect(detailFin.profit.itemReturns[0]).toMatchObject({
      reportedQuantity: null,
      returnedQuantity: null,
      needsMark: true,
    });
    expect(detailFin.profit.totalCogsMinor).toBeNull();
    expect(detailFin.profit.totalProfitMinor).toBeNull();
    expect(detailFin.profit.reason).toBe("deferred");
    // An order-level "lost" mark covers every unit, as before per-item marks existed.
    await setOrderCostTreatment(db, account.id, "408-1000002-2222222", "lost");
    const lostFin = await getOrderFinanceDetail(
      db,
      detailOrder.sellerAccountId,
      detailOrder.amazonOrderId,
      detailOrder.items,
      detailOrder.fulfillmentStatus,
    );
    expect(lostFin.profit.totalCogsMinor).toBe(60000n);
    expect(lostFin.profit.totalPackingMinor).toBe(5000n);
    await setOrderCostTreatment(db, account.id, "408-1000002-2222222", null);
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

  it("counts a sale once when it is released between two syncs (WK-03, IT-03)", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "My store");
    const orderId = "408-1000010-1010101";
    // Run 1: Amazon returns the DEFERRED sale and postage.
    await saveFinTransactions(db, account.id, fixtureTxs(orderId));
    const first = summarizeTransactionBreakdowns(
      await listOrderFinTransactions(db, account.id, orderId),
    );
    expect(first).toMatchObject({ status: "deferred", netSettlementMinor: 64948n });

    // Run 2: each row is now DEFERRED_RELEASED and linked to its RELEASED copy (real shape:
    // RELEASE_TRANSACTION_ID on the deferred row, DEFERRED_TRANSACTION_ID on the release).
    const link = (tx: FinanceTransactionInput, name: string, value: string) => ({
      ...tx,
      relatedIdentifiers: [
        ...((tx.relatedIdentifiers as unknown[] | null | undefined) ?? []),
        { relatedIdentifierName: name, relatedIdentifierValue: value },
      ],
    });
    // Synthetic ASIN on the ProductContext so the Orders and Finances products agree.
    const withAsin = (tx: FinanceTransactionInput): FinanceTransactionInput => ({
      ...tx,
      items: tx.items?.map((item) => ({
        ...item,
        contexts: item.contexts?.map((c) =>
          c.sku === "STOLE-BG-OS" ? { ...c, asin: "B0TESTS0001" } : c,
        ),
      })),
    });
    const second = fixtureTxs(orderId)
      .map(withAsin)
      .flatMap((tx) => {
        const id = String(tx.transactionId);
        return [
          link(
            { ...tx, transactionStatus: "DEFERRED_RELEASED" },
            "RELEASE_TRANSACTION_ID",
            `${id}-REL`,
          ),
          link(
            { ...tx, transactionId: `${id}-REL`, transactionStatus: "RELEASED" },
            "DEFERRED_TRANSACTION_ID",
            id,
          ),
        ];
      }) as FinanceTransactionInput[];
    await saveFinTransactions(db, account.id, second);
    const stored = await listOrderFinTransactions(db, account.id, orderId);
    expect(stored).toHaveLength(4);
    expect(activeFinTransactions(stored)).toHaveLength(2);
    const released = summarizeTransactionBreakdowns(stored);
    expect(released).toMatchObject({ status: "posted", netSettlementMinor: 64948n });

    // The same profit as W1, posted once, not doubled.
    const profit = computeOrderProfit({
      items: [{ sku: "STOLE-BG-OS", asin: "B0TESTS0001", quantityOrdered: 2 }],
      transactions: stored,
      finance: released,
      skuCosts: new Map([
        [
          "STOLE-BG-OS",
          {
            sku: "STOLE-BG-OS",
            cogsMinor: 24576n,
            packagingMinor: 0n,
            gstRateBp: 1800,
            gstMode: "exclusive",
            currency: "INR",
          },
        ],
      ]),
      returnTreatment: null,
      returns: [],
    });
    expect(profit.totalProfitMinor).toBe(6175n);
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
    // GST 0% on costs, so net GST payable = output Tax + fee Tax; TCS is added back.
    // 0010: 64948 - 34000 - (12173 - 864 - 1350) + 338 = 21327
    // 0002: 78376 - 65000 - (25902 - 12951 - 864) + (720 - 360) = 1649
    // 0003: -5664 - 85000 - (38120 - 38120 - 864) + 0 = -89800
    expect(await totalProfit()).toBe(21327n + 1649n - 89800n);
    expect(await profitOf("408-1000002-2222222")).toMatchObject({
      totalCogsMinor: 60000n,
      totalPackingMinor: 5000n,
      netGstPayableMinor: 12087n,
      tcsMinor: -360n,
      totalProfitMinor: 1649n,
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
    expect(await totalProfit()).toBe(21327n + 1649n - 89800n);

    // Marking order 0003 recovered drops its 85000 cost; clearing the mark withholds profit.
    await setOrderCostTreatment(db, account.id, "408-1000003-3333333", "recovered");
    expect(await totalProfit()).toBe(21327n + 1649n - 89800n + 85000n);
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
