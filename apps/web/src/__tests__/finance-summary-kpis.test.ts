import type { StoredFinancialSummary } from "@amazonxbaj/db";
import { describe, expect, it } from "vitest";
import {
  buildSelectableYears,
  computeMonthlySummaryKpis,
  currentIstMonth,
  shiftMonth,
} from "../components/finance-summary/summary-kpis";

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

describe("computeMonthlySummaryKpis", () => {
  it("returns not_synced for all four KPIs when summaries are empty", () => {
    expect(computeMonthlySummaryKpis([])).toEqual({
      earnings: { status: "unavailable", reason: "not_synced" },
      serviceChargesAndFees: { status: "unavailable", reason: "not_synced" },
      deductionsAndWithholdings: { status: "unavailable", reason: "not_synced" },
      netProceeds: { status: "unavailable", reason: "not_synced" },
    });
  });

  it("sums depth-0 groups across account types without double-counting child lines", () => {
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

    expect(computeMonthlySummaryKpis([cod, electronic])).toEqual({
      earnings: { status: "available", amountMinor: 300050n, currency: "INR" },
      serviceChargesAndFees: { status: "available", amountMinor: -65025n, currency: "INR" },
      deductionsAndWithholdings: { status: "unavailable", reason: "not_reported" },
      netProceeds: { status: "available", amountMinor: 235025n, currency: "INR" },
    });
  });

  it("captures other depth-0 deduction/withholding groups without double counting children", () => {
    const summary = makeSummary({
      netProceedsMinor: 75000n,
      lines: [
        {
          path: "EARNINGS",
          breakdownType: "EARNINGS",
          depth: 0,
          amountMinor: 100000n,
          currency: "INR",
        },
        {
          path: "AMAZON_SERVICE_CHARGES_AND_FEES",
          breakdownType: "AMAZON_SERVICE_CHARGES_AND_FEES",
          depth: 0,
          amountMinor: -20000n,
          currency: "INR",
        },
        {
          path: "DEDUCTIONS",
          breakdownType: "DEDUCTIONS",
          depth: 0,
          amountMinor: -5000n,
          currency: "INR",
        },
        {
          path: "DEDUCTIONS/TCS",
          breakdownType: "TCS",
          depth: 1,
          amountMinor: -5000n,
          currency: "INR",
        },
      ],
    });

    const result = computeMonthlySummaryKpis([summary]);
    expect(result.deductionsAndWithholdings).toEqual({
      status: "available",
      amountMinor: -5000n,
      currency: "INR",
    });
  });

  it("returns currency_mismatch when a summary or line is not INR", () => {
    const usd = makeSummary({
      currency: "USD",
      netProceedsMinor: 1000n,
      lines: [
        {
          path: "EARNINGS",
          breakdownType: "EARNINGS",
          depth: 0,
          amountMinor: 1000n,
          currency: "USD",
        },
      ],
    });

    const result = computeMonthlySummaryKpis([usd]);
    expect(result.earnings).toEqual({ status: "unavailable", reason: "currency_mismatch" });
    expect(result.netProceeds).toEqual({ status: "unavailable", reason: "currency_mismatch" });
  });
});

describe("month selector helpers", () => {
  it("shifts months across year boundaries", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-12", -1)).toBe("2026-11");
  });

  it("computes the current IST month regardless of UTC offset", () => {
    // 2026-11-30 18:40 UTC is 2026-12-01 00:10 IST
    expect(currentIstMonth(new Date("2026-11-30T18:40:00.000Z"))).toBe("2026-12");
  });

  it("builds unique descending selectable years", () => {
    expect(buildSelectableYears("2025-06", ["2026-11-01", "2024-03-01"], "2026-12")).toEqual([
      2026, 2025, 2024,
    ]);
  });
});
