import type { Order } from "@amazonxbaj/shared";
import { FINANCE_TRANSACTION_FIXTURES, ORDER_FIXTURES } from "@amazonxbaj/shared/testing";
import { count, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ensureSellerAccount,
  finBreakdownLines,
  finTransactions,
  listOrderFinTransactions,
  listOrderIdsForFinanceSync,
  saveFinTransactions,
  saveOrder,
  saveOrderReturns,
  type FinanceTransactionInput,
} from "../index.ts";
import { createTestDatabase, type TestDatabase } from "../testing.ts";

function fixtureTransactions(orderId: string): FinanceTransactionInput[] {
  return structuredClone(
    FINANCE_TRANSACTION_FIXTURES[orderId] ?? [],
  ) as unknown as FinanceTransactionInput[];
}

function makeOrder(
  orderId: string,
  lastUpdatedTime: string,
  fulfillmentStatus: "SHIPPED" | "CANCELLED" = "SHIPPED",
): Order {
  return {
    orderId,
    createdTime: "2026-10-01T08:00:00.000Z",
    lastUpdatedTime,
    salesChannel: { marketplaceId: "A21TJRUUN4KGV", marketplaceName: "Amazon.in" },
    fulfillment: { fulfillmentStatus, fulfilledBy: "MERCHANT" },
    orderItems: [
      { orderItemId: `${orderId}-item-1`, quantityOrdered: 1, product: { sellerSku: "SKU-1" } },
    ],
  };
}

describe("finances persistence and sync order selection", () => {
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

  it("persists transactions with exact integer paise and both summary and item breakdown hierarchies", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "My store");
    const orderId = "408-1000002-2222222";
    const txs = fixtureTransactions(orderId);

    const saved = await saveFinTransactions(db, account.id, txs);
    expect(saved).toBe(2);

    const stored = await listOrderFinTransactions(db, account.id, orderId);
    expect(stored).toHaveLength(2);
    expect(stored.map((t) => [t.transactionId, t.totalAmountMinor, t.currency])).toEqual([
      ["TX-TEST-0002-SALE", 163416n, "INR"],
      ["TX-TEST-0002-RFND", -85040n, "INR"],
    ]);

    const sale = stored[0];
    if (!sale) throw new Error("expected sale transaction");
    const byPath = new Map(sale.breakdownLines.map((line) => [line.path, line]));

    // Summary breakdowns ("breakdowns/...") and item breakdowns ("items/0/...") are both kept.
    expect(byPath.get("breakdowns/Sales")?.amountMinor).toBe(169800n);
    expect(byPath.get("breakdowns/Sales")?.parentId).toBeNull();
    expect(byPath.get("breakdowns/Sales/ProductCharges")?.parentId).toBe(
      byPath.get("breakdowns/Sales")?.id,
    );
    expect(byPath.get("breakdowns/Expenses/AmazonFees/FixedClosingFee/Base")?.amountMinor).toBe(
      -4800n,
    );
    expect(byPath.get("breakdowns/Expenses/AmazonFees/FixedClosingFee/Base")?.parentId).toBe(
      byPath.get("breakdowns/Expenses/AmazonFees/FixedClosingFee")?.id,
    );
    expect(byPath.get("items/0/ProductCharges/OurPricePrincipal")?.amountMinor).toBe(143898n);
    expect(byPath.get("items/0/ProductCharges/OurPricePrincipal")?.parentId).toBe(
      byPath.get("items/0/ProductCharges")?.id,
    );

    const refund = stored[1];
    if (!refund) throw new Error("expected refund transaction");
    const refundByPath = new Map(refund.breakdownLines.map((line) => [line.path, line]));
    expect(refundByPath.get("items/0/SyntheticUnknownCharge")?.amountMinor).toBe(-500n);
  });

  it("is idempotent on re-save, updates status/amounts, and replaces breakdown lines cleanly", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "My store");
    const orderId = "408-1000010-1010101";
    const txs = fixtureTransactions(orderId);

    await saveFinTransactions(db, account.id, txs);
    const updated = fixtureTransactions(orderId).map((tx) =>
      tx.transactionId === "TX-TEST-0010-SALE"
        ? {
            ...tx,
            transactionStatus: "RELEASED",
            breakdowns: [
              {
                breakdownType: "Sales",
                breakdownAmount: { currencyCode: "INR", currencyAmount: 798 },
              },
            ],
          }
        : tx,
    );
    await saveFinTransactions(db, account.id, updated);

    const stored = await listOrderFinTransactions(db, account.id, orderId);
    expect(stored).toHaveLength(2);
    const sale = stored.find((t) => t.transactionId === "TX-TEST-0010-SALE");
    expect(sale?.transactionStatus).toBe("RELEASED");
    expect(sale?.breakdownLines.filter((l) => l.path.startsWith("breakdowns/"))).toHaveLength(1);

    const [txCount] = await db.select({ n: count() }).from(finTransactions);
    expect(txCount?.n).toBe(2);
    expect(await saveFinTransactions(db, account.id, [])).toBe(0);
  });

  it("uses fallback amazonOrderId when relatedIdentifiers omit ORDER_ID, and rejects invalid rows atomically", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "My store");

    await saveFinTransactions(
      db,
      account.id,
      [
        {
          transactionId: "TX-FALLBACK-1",
          transactionType: "Shipment",
          postedDate: "2026-11-20T00:00:00Z",
          totalAmount: { currencyCode: "INR", currencyAmount: 100.5 },
        },
      ],
      { amazonOrderId: "408-9999999-9999999" },
    );

    const stored = await listOrderFinTransactions(db, account.id, "408-9999999-9999999");
    expect(stored[0]?.amazonOrderId).toBe("408-9999999-9999999");
    expect(stored[0]?.totalAmountMinor).toBe(10050n);

    await expect(
      saveFinTransactions(db, account.id, [
        {
          transactionId: "TX-VALID-NOT-COMMITTED",
          transactionType: "Shipment",
          postedDate: "2026-11-20T00:00:00Z",
          totalAmount: { currencyCode: "INR", currencyAmount: 10 },
        },
        {
          transactionId: "TX-BAD-PRECISION",
          transactionType: "Shipment",
          postedDate: "2026-11-20T00:00:00Z",
          totalAmount: { currencyCode: "INR", currencyAmount: 10.123 },
        },
      ]),
    ).rejects.toThrow(/decimal places/);

    const rolledBack = await db
      .select()
      .from(finTransactions)
      .where(eq(finTransactions.transactionId, "TX-VALID-NOT-COMMITTED"));
    expect(rolledBack).toHaveLength(0);
    const [lineCount] = await db.select({ n: count() }).from(finBreakdownLines);
    expect(lineCount?.n).toBe(0);
  });

  it("selects orders missing finances (except old cancelled) plus recent updates and recent returns", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "My store");
    const otherAccount = await ensureSellerAccount(db, "Other store");
    const lookbackSince = new Date("2026-11-01T00:00:00.000Z");

    // 1. Old non-cancelled order with no transactions yet -> selected.
    await saveOrder(db, account.id, makeOrder("408-0000001-0000001", "2026-10-05T00:00:00.000Z"));
    // 2. Old cancelled order with no transactions -> skipped.
    await saveOrder(
      db,
      account.id,
      makeOrder("408-0000002-0000002", "2026-10-05T00:00:00.000Z", "CANCELLED"),
    );
    // 3. Old order WITH transactions, no recent update or return -> skipped.
    await saveOrder(db, account.id, makeOrder("408-0000003-0000003", "2026-10-10T00:00:00.000Z"));
    await saveFinTransactions(
      db,
      account.id,
      [
        {
          transactionId: "TX-OLD-3",
          transactionType: "Shipment",
          postedDate: "2026-10-11T00:00:00.000Z",
          totalAmount: { currencyCode: "INR", currencyAmount: 500 },
        },
      ],
      { amazonOrderId: "408-0000003-0000003" },
    );

    // 4. Old order WITH transactions, but has a recent return -> selected to catch refund tx.
    await saveOrder(db, account.id, makeOrder("408-0000004-0000004", "2026-10-10T00:00:00.000Z"));
    await saveFinTransactions(
      db,
      account.id,
      [
        {
          transactionId: "TX-OLD-4",
          transactionType: "Shipment",
          postedDate: "2026-10-11T00:00:00.000Z",
          totalAmount: { currencyCode: "INR", currencyAmount: 500 },
        },
      ],
      { amazonOrderId: "408-0000004-0000004" },
    );
    await saveOrderReturns(db, account.id, [
      {
        fulfillmentType: "MFN",
        amazonOrderId: "408-0000004-0000004",
        sku: "SKU-1",
        asin: null,
        returnEventId: "RMA-4",
        returnDate: new Date("2026-11-15T00:00:00.000Z"),
        quantity: 1,
        reason: null,
        status: null,
        resolution: "StandardRefund",
        rmaId: "RMA-4",
        refundAmountMinor: null,
        currency: null,
        reportType: "GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE",
      },
    ]);

    // 5. Recent order WITH transactions -> selected (48h lag / status changes).
    const fixtureOrder = ORDER_FIXTURES.find((o) => o.orderId === "408-1000003-3333333");
    if (!fixtureOrder) throw new Error("missing fixture order");
    await saveOrder(db, account.id, fixtureOrder);
    await saveFinTransactions(db, account.id, fixtureTransactions("408-1000003-3333333"));

    // 7. Old order whose funds are still DEFERRED -> selected, so a late release is fetched.
    await saveOrder(db, account.id, makeOrder("408-0000007-0000007", "2026-10-10T00:00:00.000Z"));
    await saveFinTransactions(
      db,
      account.id,
      [
        {
          transactionId: "TX-OLD-7",
          transactionType: "Shipment",
          transactionStatus: "DEFERRED",
          postedDate: "2026-10-11T00:00:00.000Z",
          totalAmount: { currencyCode: "INR", currencyAmount: 500 },
        },
      ],
      { amazonOrderId: "408-0000007-0000007" },
    );

    // 6. Another account's order -> excluded.
    await saveOrder(
      db,
      otherAccount.id,
      makeOrder("408-0000099-0000099", "2026-11-20T00:00:00.000Z"),
    );

    const orderIds = await listOrderIdsForFinanceSync(db, account.id, lookbackSince);
    expect(orderIds.sort()).toEqual([
      "408-0000001-0000001",
      "408-0000004-0000004",
      "408-0000007-0000007",
      "408-1000003-3333333",
    ]);

    // Once the release lands, the old order is no longer re-checked.
    await saveFinTransactions(
      db,
      account.id,
      [
        {
          transactionId: "TX-OLD-7",
          transactionType: "Shipment",
          transactionStatus: "DEFERRED_RELEASED",
          postedDate: "2026-10-11T00:00:00.000Z",
          totalAmount: { currencyCode: "INR", currencyAmount: 500 },
        },
      ],
      { amazonOrderId: "408-0000007-0000007" },
    );
    expect(await listOrderIdsForFinanceSync(db, account.id, lookbackSince)).not.toContain(
      "408-0000007-0000007",
    );
  });

  it("stores each item line's ProductContext SKU/ASIN exactly as returned, null when absent", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "My store");
    const [sale, postage] = fixtureTransactions("408-1000010-1010101");
    if (!sale || !postage) throw new Error("expected fixture transactions");
    const withAsin = {
      ...sale,
      items: sale.items?.map((item) => ({
        ...item,
        contexts: [{ contextType: "ProductContext", sku: "STOLE-BG-OS", asin: "B0TESTSTOL01" }],
      })),
    };
    await saveFinTransactions(db, account.id, [withAsin, postage]);

    const stored = await listOrderFinTransactions(db, account.id, "408-1000010-1010101");
    const saleTx = stored.find((t) => t.transactionId === sale.transactionId);
    const postageTx = stored.find((t) => t.transactionId === postage.transactionId);
    const lines = [...(saleTx?.breakdownLines ?? []), ...(postageTx?.breakdownLines ?? [])];
    const itemLines = lines.filter((l) => l.path.startsWith("items/"));
    const summaryLines = lines.filter((l) => l.path.startsWith("breakdowns/"));
    expect(summaryLines.length).toBeGreaterThan(0);
    expect(summaryLines.every((l) => l.sku === null && l.asin === null)).toBe(true);
    // Sale item lines (including nested children) carry the SKU/ASIN.
    const saleItemLines = itemLines.filter((l) => l.finTransactionId === saleTx?.id);
    expect(saleItemLines.length).toBeGreaterThan(1);
    expect(saleItemLines.every((l) => l.sku === "STOLE-BG-OS" && l.asin === "B0TESTSTOL01")).toBe(
      true,
    );
    // The postage fee item has sku "" and no ASIN in its ProductContext: stored as null.
    const postageItemLines = itemLines.filter((l) => l.finTransactionId === postageTx?.id);
    expect(postageItemLines.length).toBeGreaterThan(0);
    expect(postageItemLines.every((l) => l.sku === null && l.asin === null)).toBe(true);
  });
});
