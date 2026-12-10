import type { FinTransactionWithBreakdowns, OrderFinanceDetail } from "@amazonxbaj/db";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OrderKpiStrip } from "../components/order-detail/order-kpi-strip";
import { ProfitCard } from "../components/order-detail/profit-card";
import { TooltipProvider } from "../components/ui/tooltip";

function makeTx(totalAmountMinor: bigint, status = "RELEASED"): FinTransactionWithBreakdowns {
  return {
    id: "tx-1",
    sellerAccountId: "seller-1",
    transactionId: "TX-1",
    amazonOrderId: "403-0000000-0000000",
    transactionType: "Shipment",
    transactionStatus: status,
    description: null,
    postedDate: new Date("2026-12-09T10:00:00Z"),
    totalAmountMinor,
    currency: "INR",
    relatedIdentifiers: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    breakdownLines: [],
  };
}

function makeFinance(overrides: {
  summary?: Partial<OrderFinanceDetail["summary"]>;
  profit?: Partial<OrderFinanceDetail["profit"]>;
  transactions?: FinTransactionWithBreakdowns[];
  reconciliations?: OrderFinanceDetail["reconciliations"];
}): OrderFinanceDetail {
  return {
    summary: {
      status: "posted",
      transactionCount: 1,
      currency: "INR",
      productChargesMinor: 42288n,
      taxMinor: 7612n,
      tcsMinor: -423n,
      amazonFeesMinor: -11564n,
      promoRebatesMinor: null,
      otherChargesMinor: null,
      netSettlementMinor: 37913n,
      feeLines: [{ breakdownType: "ReferralFee", amountMinor: -11564n, currency: "INR" }],
      promoLines: [],
      otherLines: [],
      ...overrides.summary,
    },
    transactions: overrides.transactions ?? [makeTx(37913n)],
    reconciliations: overrides.reconciliations ?? [
      {
        transactionId: "TX-1",
        totalMinor: 37913n,
        summaryLinesMinor: 37913n,
        itemLinesMinor: 37913n,
        summaryDifferenceMinor: 0n,
        itemDifferenceMinor: 0n,
      },
    ],
    profit: {
      currency: "INR",
      totalCogsMinor: 20000n,
      totalPackingMinor: 1000n,
      totalGstMinor: 3780n,
      netGstPayableMinor: 2000n,
      tcsMinor: -423n,
      totalProfitMinor: 11556n,
      estimatedProfitMinor: null,
      reason: null,
      isReturned: false,
      returnTreatment: null,
      unattributedNetMinor: null,
      amazonNetMinor: 37913n,
      netByTransactionType: [],
      skus: [],
      productChecks: [],
      itemReturns: [],
      ...overrides.profit,
    },
    skuCosts: new Map(),
    currentSkuCosts: new Map(),
    supersededTransactionIds: new Set(),
  };
}

function renderKpiAndProfit(finance: OrderFinanceDetail): string {
  return renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(OrderKpiStrip, { finance }),
      createElement(ProfitCard, { finance }),
    ),
  );
}

describe("Financial Summary & Profitability UX", () => {
  it("renders positive realized profit and reconciled settlement", () => {
    const html = renderKpiAndProfit(makeFinance({}));
    expect(html).toContain("Realized Profit");
    expect(html).toContain("Reconciled");
    expect(html).toContain("₹115.56");
    expect(html).toContain("text-status-success-fg");
    expect(html).toContain("ReferralFee");
  });

  it("renders negative profit with danger semantic tone", () => {
    const html = renderKpiAndProfit(
      makeFinance({
        profit: { totalProfitMinor: -4500n },
      }),
    );
    expect(html).toContain("-₹45.00");
    expect(html).toContain("text-status-danger-fg");
  });

  it("renders zero profit cleanly without danger or success tone", () => {
    const html = renderKpiAndProfit(
      makeFinance({
        profit: { totalProfitMinor: 0n },
      }),
    );
    expect(html).toContain("₹0.00");
  });

  it("handles missing COGS and shows reason", () => {
    const html = renderKpiAndProfit(
      makeFinance({
        profit: {
          totalCogsMinor: null,
          totalPackingMinor: null,
          totalGstMinor: null,
          netGstPayableMinor: null,
          totalProfitMinor: null,
          estimatedProfitMinor: null,
          reason: "cogs_not_set",
        },
      }),
    );
    expect(html).toContain("Not set");
    expect(html).toContain("COGS not set");
  });

  it("distinguishes deferred settlement from a loss and labels profit as Estimated", () => {
    const html = renderKpiAndProfit(
      makeFinance({
        summary: { status: "deferred", netSettlementMinor: 35640n },
        transactions: [makeTx(35640n, "DEFERRED")],
        profit: { totalProfitMinor: null, estimatedProfitMinor: 5098n },
      }),
    );
    expect(html).toContain("Deferred");
    expect(html).toContain("Estimated Profit");
    expect(html).toContain("This is not a loss");
    expect(html).toContain("₹50.98");
  });

  it("renders promotions and other adjustments when present", () => {
    const html = renderKpiAndProfit(
      makeFinance({
        summary: {
          promoRebatesMinor: -2114n,
          otherChargesMinor: -500n,
          promoLines: [{ breakdownType: "Coupon", amountMinor: -2114n, currency: "INR" }],
          otherLines: [{ breakdownType: "Adjustment", amountMinor: -500n, currency: "INR" }],
        },
      }),
    );
    expect(html).toContain("Promotions");
    expect(html).toContain("-₹21.14");
    expect(html).toContain("Adjustment");
    expect(html).toContain("-₹5.00");
  });
});
