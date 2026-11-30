// Synthetic data only: invented SKUs, ASINs, IDs and amounts.
import {
  computeOrderProfit,
  summarizeTransactionBreakdowns,
  type FinTransactionWithBreakdowns,
  type OrderDetail,
  type SkuCostLookup,
} from "@amazonxbaj/db";
import { describe, expect, it } from "vitest";
import { buildItemCostRows } from "../components/order-detail/item-rows";
import { buildLedgerView } from "../components/order-detail/ledger";
import { buildProfitWaterfall } from "../components/order-detail/waterfall";
import { marketplaceDisplayName } from "../server/marketplace";

type Line = FinTransactionWithBreakdowns["breakdownLines"][number];

function line(id: string, path: string, amountMinor: bigint, extra: Partial<Line> = {}): Line {
  return {
    id,
    sellerAccountId: "seller",
    finTransactionId: "tx",
    parentId: null,
    breakdownType: path.split("/").at(-1) ?? "UNKNOWN",
    path,
    sku: null,
    asin: null,
    amountMinor,
    currency: "INR",
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...extra,
  };
}

function tx(
  status: string,
  totalAmountMinor: bigint,
  breakdownLines: Line[],
): FinTransactionWithBreakdowns {
  return {
    id: "tx",
    sellerAccountId: "seller",
    transactionId: "TX-SYNTH-1",
    amazonOrderId: "408-0000000-0000000",
    transactionType: "Shipment",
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

const A = { sku: "SYN-SKU-A", asin: "B0SYNTHA01" };
const B = { sku: "SYN-SKU-B", asin: "B0SYNTHB01" };

// Sale of 1000.00: product 900.00, tax 100.00, fee -120.00 (base -101.70, GST -18.30), TCS -9.00
// => settlement 871.00. Net GST payable = 10000 - 1830 - 0 = 8170; TCS is added back.
function saleLines(): Line[] {
  return [
    line("p", "items/0/ProductCharges", 90000n, A),
    line("pp", "items/0/ProductCharges/OurPricePrincipal", 90000n, { ...A, parentId: "p" }),
    line("t", "items/0/Tax", 10000n, A),
    line("f", "items/0/AmazonFees", -12000n, A),
    line("fc", "items/0/AmazonFees/FixedClosingFee", -12000n, { parentId: "f" }),
    line("fb", "items/0/AmazonFees/FixedClosingFee/Base", -10170n, { parentId: "fc" }),
    line("ft", "items/0/AmazonFees/FixedClosingFee/Tax", -1830n, { parentId: "fc" }),
    line("c", "items/0/TaxCollectedAtSource", -900n, A),
  ];
}

const costs = new Map<string, SkuCostLookup>([
  [
    "SYN-SKU-A",
    {
      sku: "SYN-SKU-A",
      cogsMinor: 40000n,
      packagingMinor: 1000n,
      gstRateBp: 0,
      gstMode: "exclusive",
      currency: "INR",
    },
  ],
]);

function profitOf(status: string, total = 87100n, skuCosts = costs) {
  const transactions = [tx(status, total, saleLines())];
  const summary = summarizeTransactionBreakdowns(transactions);
  const profit = computeOrderProfit({
    items: [{ orderItemId: "item-a", ...A, quantityOrdered: 1 }],
    transactions,
    finance: summary,
    skuCosts,
    returnTreatment: null,
    returns: [],
  });
  return { summary, profit };
}

describe("buildProfitWaterfall", () => {
  it("lists each figure once in calculation order and ends in profit", () => {
    const { summary, profit } = profitOf("RELEASED");
    const { rows } = buildProfitWaterfall(summary, profit);
    expect(rows.map((row) => [row.label, row.amountMinor])).toEqual([
      ["Customer paid (product charges + tax)", 100000n],
      ["Amazon fees", -12000n],
      ["TCS", -900n],
      ["Amazon settlement", 87100n],
      ["COGS", -40000n],
      ["Packing", -1000n],
      ["GST on costs", -0n],
      ["Net GST payable", -8170n],
      ["TCS added back (claimable)", 900n],
      ["Profit", 38830n],
    ]);
  });

  it("shows an Unreconciled row when the steps do not add up to Amazon's total", () => {
    const { summary, profit } = profitOf("RELEASED", 87000n);
    const row = buildProfitWaterfall(summary, profit).rows.find((r) => r.kind === "unreconciled");
    expect(row).toMatchObject({ label: "Unreconciled", amountMinor: -100n });
  });

  it("labels a deferred settlement's profit as an estimate", () => {
    const { summary, profit } = profitOf("DEFERRED");
    const rows = buildProfitWaterfall(summary, profit).rows;
    expect(rows.find((r) => r.kind === "subtotal")?.label).toBe("Amazon settlement (deferred)");
    expect(rows.at(-1)).toEqual({
      label: "Estimate: settlement deferred until delivery",
      amountMinor: 38830n,
      note: null,
      kind: "result",
    });
  });

  it("keeps profit null with the reason when a seller input is missing", () => {
    const { summary, profit } = profitOf("DEFERRED", 87100n, new Map());
    expect(buildProfitWaterfall(summary, profit).rows.at(-1)).toMatchObject({
      label: "Profit",
      amountMinor: null,
      note: "COGS not set",
    });
  });
});

describe("buildLedgerView", () => {
  it("groups item lines by SKU and merges single-child chains with the same amount", () => {
    const view = buildLedgerView(tx("RELEASED", 87100n, saleLines()));
    expect(view.byTransaction).toBeNull();
    expect(view.viewsDiffer).toBe(false);
    expect(view.byItem?.[0]?.label).toBe("SYN-SKU-A");
    expect(view.byItem?.[0]?.nodes.map((node) => node.label)).toEqual([
      "ProductCharges › OurPricePrincipal",
      "Tax",
      "AmazonFees › FixedClosingFee",
      "TaxCollectedAtSource",
    ]);
    expect(view.byItem?.[0]?.nodes[0]?.children).toEqual([]);
  });

  it("offers both views only when item and transaction lines disagree", () => {
    const agree = [...saleLines(), line("s", "breakdowns/0/Total", 87100n)];
    expect(buildLedgerView(tx("RELEASED", 87100n, agree)).viewsDiffer).toBe(false);
    const differ = [...saleLines(), line("s", "breakdowns/0/Total", 80000n)];
    const view = buildLedgerView(tx("RELEASED", 87100n, differ));
    expect(view.viewsDiffer).toBe(true);
    expect(view.byTransaction?.[0]?.nodes[0]?.label).toBe("Total");
  });

  it("names an item group without a SKU by its position", () => {
    const view = buildLedgerView(tx("RELEASED", 100n, [line("x", "items/1/ProductCharges", 100n)]));
    expect(view.byItem?.[0]?.label).toBe("Item 2 (no SKU)");
  });
});

describe("buildItemCostRows", () => {
  const baseItem = {
    orderId: "order",
    asin: null,
    title: null,
    quantityFulfilled: null,
    quantityUnfulfilled: null,
    proceedsTotalMinor: null,
    programs: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
  const items = [
    {
      ...baseItem,
      id: "item-b",
      amazonOrderItemId: "OI-B",
      sku: B.sku,
      title: "Second",
      quantityOrdered: 2,
      unitPriceMinor: 5000n,
      currency: "INR",
    },
    {
      ...baseItem,
      id: "item-a",
      amazonOrderItemId: "OI-A",
      sku: A.sku,
      title: "First",
      quantityOrdered: 1,
      unitPriceMinor: 90000n,
      currency: "INR",
    },
    {
      ...baseItem,
      id: "item-a2",
      amazonOrderItemId: "OI-A2",
      sku: A.sku,
      title: "First again",
      quantityOrdered: 1,
      unitPriceMinor: 90000n,
      currency: "INR",
    },
  ] as unknown as OrderDetail["items"];

  it("pairs rows by order item ID and gives one cost form per SKU", () => {
    const transactions = [tx("RELEASED", 87100n, saleLines())];
    const summary = summarizeTransactionBreakdowns(transactions);
    const profit = computeOrderProfit({
      // Profit input order differs from the stored item order on purpose.
      items: [
        { orderItemId: "item-a", ...A, quantityOrdered: 1 },
        { orderItemId: "item-a2", ...A, quantityOrdered: 1 },
        { orderItemId: "item-b", ...B, quantityOrdered: 2 },
      ],
      transactions,
      finance: summary,
      skuCosts: costs,
      returnTreatment: null,
      returns: [],
    });
    const rows = buildItemCostRows({ items }, { profit, skuCosts: costs, currentSkuCosts: costs });
    expect(rows.map((row) => [row.key, row.title, row.editsCosts])).toEqual([
      ["item-a", "First", true],
      ["item-a2", "First again", false],
      ["item-b", "Second", true],
    ]);
    expect(rows[0]).toMatchObject({ cogs: "₹400.00", packing: "₹10.00", gst: "0.00% exclusive" });
    expect(rows[2]).toMatchObject({ cogs: "Not set", costNote: "COGS not set" });
    // SYN-SKU-B is not in the Finances lines, so only its row shows the Finances values.
    expect(rows[0]?.issue).toBeNull();
    expect(rows[2]?.issue).toBe("Not found in Finances ProductContext");
  });
});

describe("buildItemCostRows returns and cost versions", () => {
  it("adds return controls, per-SKU profit, and seeds the form from current costs", () => {
    const transactions = [tx("RELEASED", 87100n, saleLines())];
    const summary = summarizeTransactionBreakdowns(transactions);
    const profit = computeOrderProfit({
      items: [{ orderItemId: "item-a", amazonOrderItemId: "OI-A", ...A, quantityOrdered: 3 }],
      transactions,
      finance: summary,
      skuCosts: costs,
      returnTreatment: null,
      returns: [{ sku: A.sku, quantity: 1 }],
    });
    const current = new Map(costs);
    const applied = costs.get(A.sku);
    if (!applied) throw new Error("expected cost");
    current.set(A.sku, { ...applied, cogsMinor: 55500n });
    const items = [
      {
        id: "item-a",
        amazonOrderItemId: "OI-A",
        sku: A.sku,
        title: "Synthetic",
        quantityOrdered: 3,
        unitPriceMinor: 30000n,
        currency: "INR",
      },
    ] as unknown as OrderDetail["items"];
    const [row] = buildItemCostRows(
      { items },
      { profit, skuCosts: costs, currentSkuCosts: current },
    );
    expect(row?.returnState).toEqual({
      amazonOrderItemId: "OI-A",
      ordered: 3,
      returned: 1,
      source: "report",
      needsCount: false,
      treatment: null,
      hasItemMark: false,
      needsMark: true,
      sellerCount: null,
    });
    expect(row?.profit).toBe("Mark returned costs");
    // The table shows the version applied to this order; the form starts from current costs.
    expect(row?.cogs).toBe("₹400.00");
    expect(row?.cogsInput).toBe("555.00");
  });
});

describe("marketplaceDisplayName", () => {
  it("names only the configured marketplace and falls back to the raw ID", () => {
    const env = { MARKETPLACE_ID: "SYNTHMKT1" };
    expect(marketplaceDisplayName("SYNTHMKT1", env)).toBe("Amazon.in");
    expect(marketplaceDisplayName("OTHERMKT", env)).toBe("OTHERMKT");
    expect(marketplaceDisplayName("SYNTHMKT1", {})).toBe("SYNTHMKT1");
    expect(marketplaceDisplayName(null, env)).toBeNull();
  });
});
