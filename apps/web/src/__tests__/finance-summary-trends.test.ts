import type { StoredFinancialSummary } from "@amazonxbaj/db";
import { describe, expect, it } from "vitest";
import {
  buildCategoryFeeBreakdown,
  buildMonthlyTrendSeries,
  computeMonthComparisons,
  daysInMonth,
  formatPctTenths,
  getCoverageInfo,
} from "../components/finance-summary/trends-helpers";

function makeSummary(overrides: Partial<StoredFinancialSummary> = {}): StoredFinancialSummary {
  return {
    accountType: "ELECTRONIC_TRANSACTIONS",
    marketplaceId: "A21TJRUUN4KGV",
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    netProceedsMinor: 150000n,
    currency: "INR",
    fetchedAt: new Date("2026-12-01T00:00:00.000Z"),
    lines: [],
    ...overrides,
  };
}

describe("daysInMonth & getCoverageInfo", () => {
  it("detects full vs partial month coverage including leap years", () => {
    expect(daysInMonth("2026-11-01")).toBe(30);
    expect(daysInMonth("2026-12-01")).toBe(31);
    expect(daysInMonth("2024-02-01")).toBe(29);

    expect(
      getCoverageInfo([makeSummary({ periodStart: "2026-11-01", periodEnd: "2026-11-30" })]),
    ).toEqual({
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      coveredDays: 30,
      totalDays: 30,
      isPartial: false,
    });

    expect(
      getCoverageInfo([makeSummary({ periodStart: "2026-12-01", periodEnd: "2026-12-09" })]),
    ).toEqual({
      periodStart: "2026-12-01",
      periodEnd: "2026-12-09",
      coveredDays: 9,
      totalDays: 31,
      isPartial: true,
    });
  });
});

describe("computeMonthComparisons", () => {
  it("computes sales, fee, advertising, and net proceeds diffs and flags partial coverage", () => {
    const prev = [
      makeSummary({
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        netProceedsMinor: 100000n,
        lines: [
          {
            path: "EARNINGS/SALES",
            breakdownType: "SALES",
            depth: 1,
            amountMinor: 200000n,
            currency: "INR",
          },
          {
            path: "AMAZON_SERVICE_CHARGES_AND_FEES/AMAZON_FEES",
            breakdownType: "AMAZON_FEES",
            depth: 1,
            amountMinor: -80000n,
            currency: "INR",
          },
          {
            path: "AMAZON_SERVICE_CHARGES_AND_FEES/ADVERTISING",
            breakdownType: "ADVERTISING",
            depth: 1,
            amountMinor: -20000n,
            currency: "INR",
          },
        ],
      }),
    ];
    const curr = [
      makeSummary({
        periodStart: "2026-12-01",
        periodEnd: "2026-12-09",
        netProceedsMinor: 125000n,
        lines: [
          {
            path: "EARNINGS/SALES",
            breakdownType: "SALES",
            depth: 1,
            amountMinor: 250000n,
            currency: "INR",
          },
          {
            path: "AMAZON_SERVICE_CHARGES_AND_FEES/AMAZON_FEES",
            breakdownType: "AMAZON_FEES",
            depth: 1,
            amountMinor: -100000n,
            currency: "INR",
          },
          {
            path: "AMAZON_SERVICE_CHARGES_AND_FEES/ADVERTISING",
            breakdownType: "ADVERTISING",
            depth: 1,
            amountMinor: -25000n,
            currency: "INR",
          },
        ],
      }),
    ];

    const result = computeMonthComparisons(curr, prev, "2026-12", "2026-11");
    expect(result.coverageWarning).toContain("Coverage differs");
    expect(result.coverageWarning).toContain("9 of 31 days");
    expect(result.sales).toEqual({
      status: "available",
      currentMinor: 250000n,
      previousMinor: 200000n,
      diffMinor: 50000n,
      pctTenths: 250,
      currency: "INR",
    });
    expect(result.amazonFees).toEqual({
      status: "available",
      currentMinor: -100000n,
      previousMinor: -80000n,
      diffMinor: 20000n,
      pctTenths: 250,
      currency: "INR",
    });
    expect(result.advertising).toEqual({
      status: "available",
      currentMinor: -25000n,
      previousMinor: -20000n,
      diffMinor: 5000n,
      pctTenths: 250,
      currency: "INR",
    });
    expect(result.netProceeds).toEqual({
      status: "available",
      currentMinor: 125000n,
      previousMinor: 100000n,
      diffMinor: 25000n,
      pctTenths: 250,
      currency: "INR",
    });
  });

  it("handles zero previous amount without dividing by zero and handles missing previous month", () => {
    const prevZero = [
      makeSummary({
        periodStart: "2026-10-01",
        periodEnd: "2026-10-31",
        netProceedsMinor: 0n,
        lines: [
          {
            path: "EARNINGS/SALES",
            breakdownType: "SALES",
            depth: 1,
            amountMinor: 0n,
            currency: "INR",
          },
        ],
      }),
    ];
    const curr = [
      makeSummary({
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        netProceedsMinor: 50000n,
        lines: [
          {
            path: "EARNINGS/SALES",
            breakdownType: "SALES",
            depth: 1,
            amountMinor: 50000n,
            currency: "INR",
          },
        ],
      }),
    ];

    const zeroRes = computeMonthComparisons(curr, prevZero, "2026-11", "2026-10");
    expect(zeroRes.coverageWarning).toBeNull();
    expect(zeroRes.sales).toMatchObject({
      status: "available",
      diffMinor: 50000n,
      pctTenths: null,
    });
    expect(formatPctTenths(null)).toBe("N/A");

    const missingPrev = computeMonthComparisons(curr, [], "2026-11", "2026-10");
    expect(missingPrev.sales).toMatchObject({ status: "unavailable", reason: "no_previous" });
  });
});

describe("buildMonthlyTrendSeries & buildCategoryFeeBreakdown", () => {
  it("sorts trend series chronologically without inventing missing months", () => {
    const nov = makeSummary({
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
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
          path: "AMAZON_SERVICE_CHARGES_AND_FEES",
          breakdownType: "AMAZON_SERVICE_CHARGES_AND_FEES",
          depth: 0,
          amountMinor: -50000n,
          currency: "INR",
        },
      ],
    });
    const dec = makeSummary({
      periodStart: "2026-12-01",
      periodEnd: "2026-12-09",
      netProceedsMinor: 80000n,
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
      ],
    });

    const points = buildMonthlyTrendSeries([
      { periodStart: "2026-12-01", summaries: [dec] },
      { periodStart: "2026-11-01", summaries: [nov] },
    ]);
    expect(
      points.map((p) => [
        p.monthYm,
        p.isPartial,
        p.earningsMinor,
        p.deductionsMinor,
        p.netProceedsMinor,
      ]),
    ).toEqual([
      ["2026-11", false, 200000n, 50000n, 150000n],
      ["2026-12", true, 100000n, 20000n, 80000n],
    ]);
  });

  it("builds horizontal fee breakdown sorted by magnitude with percentage share", () => {
    const summary = makeSummary({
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
          path: "AMAZON_SERVICE_CHARGES_AND_FEES/ADVERTISING",
          breakdownType: "ADVERTISING",
          depth: 1,
          amountMinor: -10000n,
          currency: "INR",
        },
        {
          path: "AMAZON_SERVICE_CHARGES_AND_FEES/AMAZON_FEES",
          breakdownType: "AMAZON_FEES",
          depth: 1,
          amountMinor: -30000n,
          currency: "INR",
        },
      ],
    });

    expect(buildCategoryFeeBreakdown([summary])).toEqual([
      {
        code: "AMAZON_FEES",
        label: "Amazon fees",
        amountMinor: -30000n,
        absMinor: 30000n,
        sharePctTenths: 750,
      },
      {
        code: "ADVERTISING",
        label: "Advertising",
        amountMinor: -10000n,
        absMinor: 10000n,
        sharePctTenths: 250,
      },
    ]);
  });
});
