import type { StoredFinancialSummary } from "@amazonxbaj/db";
import { describe, expect, it } from "vitest";
import {
  buildSummaryBreakdownGroups,
  formatBreakdownLabel,
} from "../components/finance-summary/breakdown-helpers";

function makeSummary(overrides: Partial<StoredFinancialSummary> = {}): StoredFinancialSummary {
  return {
    accountType: "COD_FEES",
    marketplaceId: "A21TJRUUN4KGV",
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    netProceedsMinor: 85025n,
    currency: "INR",
    fetchedAt: new Date("2026-12-01T00:00:00.000Z"),
    lines: [],
    ...overrides,
  };
}

describe("formatBreakdownLabel", () => {
  it("maps known Amazon breakdown codes to seller-friendly labels and title-cases unknown codes", () => {
    expect(formatBreakdownLabel("EARNINGS")).toBe("Earnings");
    expect(formatBreakdownLabel("SALES")).toBe("Sales");
    expect(formatBreakdownLabel("PRODUCT_TAX")).toBe("Product taxes");
    expect(formatBreakdownLabel("PROMOTIONAL_REBATES")).toBe("Promotional rebates");
    expect(formatBreakdownLabel("AMAZON_SERVICE_CHARGES_AND_FEES")).toBe("Amazon charges");
    expect(formatBreakdownLabel("AMAZON_FEES")).toBe("Amazon fees");
    expect(formatBreakdownLabel("ADVERTISING")).toBe("Advertising");
    expect(formatBreakdownLabel("REIMBURSEMENTS")).toBe("Reimbursements");
    expect(formatBreakdownLabel("TCS")).toBe("TCS");
    expect(formatBreakdownLabel("SOME_CUSTOM_FEE")).toBe("Some Custom Fee");
  });
});

describe("buildSummaryBreakdownGroups", () => {
  it("groups actual API categories without forcing unsupported ones and reconciles totals", () => {
    const cod = makeSummary({
      accountType: "COD_FEES",
      netProceedsMinor: 85025n,
      lines: [
        {
          path: "EARNINGS",
          breakdownType: "EARNINGS",
          depth: 0,
          amountMinor: 100050n,
          currency: "INR",
        },
        {
          path: "EARNINGS/SALES",
          breakdownType: "SALES",
          depth: 1,
          amountMinor: 90000n,
          currency: "INR",
        },
        {
          path: "EARNINGS/PRODUCT_TAX",
          breakdownType: "PRODUCT_TAX",
          depth: 1,
          amountMinor: 11050n,
          currency: "INR",
        },
        {
          path: "EARNINGS/PROMOTIONAL_REBATES",
          breakdownType: "PROMOTIONAL_REBATES",
          depth: 1,
          amountMinor: -1000n,
          currency: "INR",
        },
        {
          path: "AMAZON_SERVICE_CHARGES_AND_FEES",
          breakdownType: "AMAZON_SERVICE_CHARGES_AND_FEES",
          depth: 0,
          amountMinor: -15025n,
          currency: "INR",
        },
        {
          path: "AMAZON_SERVICE_CHARGES_AND_FEES/AMAZON_FEES",
          breakdownType: "AMAZON_FEES",
          depth: 1,
          amountMinor: -15025n,
          currency: "INR",
        },
      ],
    });
    const electronic = makeSummary({
      accountType: "ELECTRONIC_TRANSACTIONS",
      netProceedsMinor: 150000n,
      lines: [
        {
          path: "EARNINGS",
          breakdownType: "EARNINGS",
          depth: 0,
          amountMinor: 200000n,
          currency: "INR",
        },
        {
          path: "EARNINGS/SALES",
          breakdownType: "SALES",
          depth: 1,
          amountMinor: 200000n,
          currency: "INR",
        },
        {
          path: "AMAZON_SERVICE_CHARGES_AND_FEES",
          breakdownType: "AMAZON_SERVICE_CHARGES_AND_FEES",
          depth: 0,
          amountMinor: -50000n,
          currency: "INR",
        },
        {
          path: "AMAZON_SERVICE_CHARGES_AND_FEES/ADVERTISING",
          breakdownType: "ADVERTISING",
          depth: 1,
          amountMinor: -12000n,
          currency: "INR",
        },
        {
          path: "AMAZON_SERVICE_CHARGES_AND_FEES/AMAZON_FEES",
          breakdownType: "AMAZON_FEES",
          depth: 1,
          amountMinor: -38000n,
          currency: "INR",
        },
      ],
    });

    const data = buildSummaryBreakdownGroups([cod, electronic]);
    expect(data.columns).toEqual([
      { accountType: "COD_FEES", label: "COD fees" },
      { accountType: "ELECTRONIC_TRANSACTIONS", label: "Electronic transactions" },
    ]);

    // Only Earnings and Amazon charges exist in the API payload; Adjustments/Deductions are not forced.
    expect(data.groups.map((g) => g.code)).toEqual(["EARNINGS", "AMAZON_SERVICE_CHARGES_AND_FEES"]);

    const earnings = data.groups[0];
    expect(earnings?.label).toBe("Earnings");
    expect(earnings?.kind).toBe("income");
    expect(earnings?.totalMinor).toBe(300050n);
    expect(earnings?.rows.map((r) => r.label)).toEqual([
      "Product taxes",
      "Promotional rebates",
      "Sales",
    ]);

    const charges = data.groups[1];
    expect(charges?.label).toBe("Amazon charges");
    expect(charges?.kind).toBe("deduction");
    expect(charges?.totalMinor).toBe(-65025n);
    const advertising = charges?.rows.find((r) => r.code === "ADVERTISING");
    expect(advertising?.label).toBe("Advertising");
    expect(advertising?.cells).toEqual([
      { accountType: "COD_FEES", amountMinor: null, currency: null },
      { accountType: "ELECTRONIC_TRANSACTIONS", amountMinor: -12000n, currency: "INR" },
    ]);
    expect(advertising?.totalMinor).toBe(-12000n);

    expect(data.netProceeds.cells).toEqual([
      { accountType: "COD_FEES", amountMinor: 85025n, currency: "INR" },
      { accountType: "ELECTRONIC_TRANSACTIONS", amountMinor: 150000n, currency: "INR" },
    ]);
    expect(data.netProceeds.totalMinor).toBe(235025n);
  });
});
