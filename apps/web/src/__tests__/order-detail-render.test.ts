// Server-renders order detail components with synthetic data (no DOM library installed).
import type { FinTransactionWithBreakdowns, OrderFinanceDetail } from "@amazonxbaj/db";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { FinanceLedger } from "../components/order-detail/finance-ledger";
import type { ItemCostRow } from "../components/order-detail/item-rows";
import { ItemsCostsTable } from "../components/order-detail/items-costs-table";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));

function row(overrides: Partial<ItemCostRow>): ItemCostRow {
  return {
    key: "item-1",
    title: "Synthetic item",
    orderSku: "SYN-SKU-A",
    orderAsin: "B0SYNTHA01",
    quantity: 1,
    unitPrice: "₹100.00",
    profit: "₹10.00",
    returnState: null,
    cogs: "₹50.00",
    packing: "₹5.00",
    gst: "Not set",
    costNote: null,
    issue: null,
    financeSku: "SYN-SKU-A",
    financeAsin: "B0SYNTHA01",
    editsCosts: true,
    cogsInput: "50.00",
    packingInput: "5.00",
    gstRateInput: "",
    gstMode: null,
    ...overrides,
  };
}

const countAlerts = (html: string) => (html.match(/role="alert"/g) ?? []).length;

describe("ItemsCostsTable", () => {
  const render = (rows: ItemCostRow[], orderLevelCharges: string | null = null) =>
    renderToStaticMarkup(
      createElement(ItemsCostsTable, {
        rows,
        sellerAccountId: "seller",
        amazonOrderId: "408-0000000-0000000",
        orderLevelCharges,
      }),
    );

  it("shows one summary alert for flagged rows and Finances values only where flagged", () => {
    const html = render([
      row({ key: "a", issue: "ASIN missing in Finances", financeAsin: null }),
      row({ key: "b", orderSku: "SYN-SKU-B", issue: "SKU differs", financeSku: "SYN-OTHER" }),
      row({ key: "c", orderSku: "SYN-SKU-C" }),
    ]);
    expect(countAlerts(html)).toBe(1);
    expect(html).toContain("2 items: SKU or ASIN differs");
    expect((html.match(/Finances: /g) ?? []).length).toBe(4);
    expect(html).toContain("Finances: SYN-OTHER");
  });

  it("offers one Edit per SKU, a profit per SKU, and the order-level charge note", () => {
    const html = render(
      [
        row({ key: "a" }),
        row({ key: "a2", editsCosts: false, profit: null }),
        row({ key: "b", orderSku: "SYN-SKU-B" }),
      ],
      "-₹88.50",
    );
    expect((html.match(/aria-label="Edit costs for /g) ?? []).length).toBe(2);
    expect(html).toContain("Same SKU as above");
    expect(html).toContain("In row above");
    expect(html).toContain("Order-level charges of <strong>-₹88.50</strong>");
    expect(countAlerts(html)).toBe(0);
  });
});

type Line = FinTransactionWithBreakdowns["breakdownLines"][number];

function line(id: string, path: string, amountMinor: bigint, parentId: string | null = null): Line {
  return {
    id,
    sellerAccountId: "seller",
    finTransactionId: "tx",
    parentId,
    breakdownType: path.split("/").at(-1) ?? "UNKNOWN",
    path,
    sku: "SYN-SKU-A",
    asin: null,
    amountMinor,
    currency: "INR",
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
}

function ledgerHtml(totalAmountMinor: bigint, itemDifferenceMinor: bigint): string {
  const tx: FinTransactionWithBreakdowns = {
    id: "tx",
    sellerAccountId: "seller",
    transactionId: "TX-SYNTH-1",
    amazonOrderId: "408-0000000-0000000",
    transactionType: "Shipment",
    transactionStatus: "RELEASED",
    description: null,
    postedDate: new Date(0),
    totalAmountMinor,
    currency: "INR",
    relatedIdentifiers: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    breakdownLines: [
      line("p", "items/0/ProductCharges", 10000n),
      line("pp", "items/0/ProductCharges/OurPricePrincipal", 10000n, "p"),
    ],
  };
  const finance = {
    transactions: [tx],
    reconciliations: [
      {
        transactionId: tx.transactionId,
        totalMinor: totalAmountMinor,
        summaryLinesMinor: null,
        itemLinesMinor: 10000n,
        summaryDifferenceMinor: null,
        itemDifferenceMinor,
      },
    ],
    supersededTransactionIds: new Set<string>(),
  } as unknown as OrderFinanceDetail;
  return renderToStaticMarkup(createElement(FinanceLedger, { finance }));
}

describe("FinanceLedger", () => {
  it("collapses each transaction, merges single-child chains and tags a reconciled one", () => {
    const html = ledgerHtml(10000n, 0n);
    expect(html).toContain("<details");
    expect(html).not.toMatch(/<details[^>]* open/);
    expect(html).toContain("ProductCharges › OurPricePrincipal");
    expect(html).toContain("SYN-SKU-A");
    expect(html).toContain("Reconciled");
    expect(html).not.toContain("Does not reconcile");
  });

  it("opens and labels a transaction whose lines do not reconcile", () => {
    const html = ledgerHtml(9000n, 1000n);
    expect(html).toMatch(/<details[^>]* open/);
    expect(html).toContain("Does not reconcile");
    expect(html).toContain("Does not reconcile: Item breakdowns − Amazon total");
  });
});
