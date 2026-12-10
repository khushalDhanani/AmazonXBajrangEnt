import type { StoredFinancialBalance, StoredFinancialSummary } from "@amazonxbaj/db";
import { describe, expect, it } from "vitest";
import {
  buildBalanceBreakdownTable,
  computeBalanceOverview,
} from "../components/finance-summary/balance-helpers";
import { buildSummaryBreakdownGroups } from "../components/finance-summary/breakdown-helpers";
import { computeMonthlySummaryKpis, shiftMonth } from "../components/finance-summary/summary-kpis";
import {
  buildMonthlyTrendSeries,
  computeMonthComparisons,
} from "../components/finance-summary/trends-helpers";

const decCod: StoredFinancialSummary = {
  accountType: "COD_FEES",
  marketplaceId: "A21TJRUUN4KGV",
  periodStart: "2026-12-01",
  periodEnd: "2026-12-09",
  netProceedsMinor: 1742359n,
  currency: "INR",
  fetchedAt: new Date("2026-12-10T04:00:00.000Z"),
  lines: [
    {
      path: "EARNINGS",
      breakdownType: "EARNINGS",
      depth: 0,
      amountMinor: 2291625n,
      currency: "INR",
    },
    {
      path: "EARNINGS/SALES",
      breakdownType: "SALES",
      depth: 1,
      amountMinor: 1976057n,
      currency: "INR",
    },
    {
      path: "EARNINGS/PRODUCT_TAX",
      breakdownType: "PRODUCT_TAX",
      depth: 1,
      amountMinor: 345800n,
      currency: "INR",
    },
    {
      path: "EARNINGS/PROMOTIONAL_REBATES",
      breakdownType: "PROMOTIONAL_REBATES",
      depth: 1,
      amountMinor: -30232n,
      currency: "INR",
    },
    {
      path: "AMAZON_SERVICE_CHARGES_AND_FEES",
      breakdownType: "AMAZON_SERVICE_CHARGES_AND_FEES",
      depth: 0,
      amountMinor: -539722n,
      currency: "INR",
    },
    {
      path: "AMAZON_SERVICE_CHARGES_AND_FEES/AMAZON_FEES",
      breakdownType: "AMAZON_FEES",
      depth: 1,
      amountMinor: -555072n,
      currency: "INR",
    },
    {
      path: "AMAZON_SERVICE_CHARGES_AND_FEES/REIMBURSEMENTS",
      breakdownType: "REIMBURSEMENTS",
      depth: 1,
      amountMinor: 15350n,
      currency: "INR",
    },
    {
      path: "DEDUCTIONS_AND_WITHHOLDINGS",
      breakdownType: "DEDUCTIONS_AND_WITHHOLDINGS",
      depth: 0,
      amountMinor: -9544n,
      currency: "INR",
    },
    {
      path: "DEDUCTIONS_AND_WITHHOLDINGS/TCS",
      breakdownType: "TCS",
      depth: 1,
      amountMinor: -9544n,
      currency: "INR",
    },
  ],
};

const decElectronic: StoredFinancialSummary = {
  accountType: "ELECTRONIC_TRANSACTIONS",
  marketplaceId: "A21TJRUUN4KGV",
  periodStart: "2026-12-01",
  periodEnd: "2026-12-09",
  netProceedsMinor: 2931761n,
  currency: "INR",
  fetchedAt: new Date("2026-12-10T04:00:00.000Z"),
  lines: [
    {
      path: "EARNINGS",
      breakdownType: "EARNINGS",
      depth: 0,
      amountMinor: 4016587n,
      currency: "INR",
    },
    {
      path: "EARNINGS/SALES",
      breakdownType: "SALES",
      depth: 1,
      amountMinor: 3481926n,
      currency: "INR",
    },
    {
      path: "EARNINGS/PRODUCT_TAX",
      breakdownType: "PRODUCT_TAX",
      depth: 1,
      amountMinor: 612504n,
      currency: "INR",
    },
    {
      path: "EARNINGS/PROMOTIONAL_REBATES",
      breakdownType: "PROMOTIONAL_REBATES",
      depth: 1,
      amountMinor: -77843n,
      currency: "INR",
    },
    {
      path: "AMAZON_SERVICE_CHARGES_AND_FEES",
      breakdownType: "AMAZON_SERVICE_CHARGES_AND_FEES",
      depth: 0,
      amountMinor: -1067815n,
      currency: "INR",
    },
    {
      path: "AMAZON_SERVICE_CHARGES_AND_FEES/AMAZON_FEES",
      breakdownType: "AMAZON_FEES",
      depth: 1,
      amountMinor: -1003590n,
      currency: "INR",
    },
    {
      path: "AMAZON_SERVICE_CHARGES_AND_FEES/ADVERTISING",
      breakdownType: "ADVERTISING",
      depth: 1,
      amountMinor: -64225n,
      currency: "INR",
    },
    {
      path: "DEDUCTIONS_AND_WITHHOLDINGS",
      breakdownType: "DEDUCTIONS_AND_WITHHOLDINGS",
      depth: 0,
      amountMinor: -17011n,
      currency: "INR",
    },
    {
      path: "DEDUCTIONS_AND_WITHHOLDINGS/TCS",
      breakdownType: "TCS",
      depth: 1,
      amountMinor: -17011n,
      currency: "INR",
    },
  ],
};

const decBalances: StoredFinancialBalance[] = [
  {
    marketplaceId: "A21TJRUUN4KGV",
    accountType: "COD_FEES",
    snapshotDate: "2026-12-10",
    path: "TOTAL",
    balanceType: "TOTAL",
    depth: 0,
    amountMinor: 2440954n,
    currency: "INR",
    lastUpdatedTime: null,
    fetchedAt: new Date("2026-12-10T04:00:00.000Z"),
  },
  {
    marketplaceId: "A21TJRUUN4KGV",
    accountType: "COD_FEES",
    snapshotDate: "2026-12-10",
    path: "TOTAL/AVAILABLE",
    balanceType: "AVAILABLE",
    depth: 1,
    amountMinor: 51995n,
    currency: "INR",
    lastUpdatedTime: null,
    fetchedAt: new Date("2026-12-10T04:00:00.000Z"),
  },
  {
    marketplaceId: "A21TJRUUN4KGV",
    accountType: "COD_FEES",
    snapshotDate: "2026-12-10",
    path: "TOTAL/RESERVED",
    balanceType: "RESERVED",
    depth: 1,
    amountMinor: 2388959n,
    currency: "INR",
    lastUpdatedTime: null,
    fetchedAt: new Date("2026-12-10T04:00:00.000Z"),
  },
  {
    marketplaceId: "A21TJRUUN4KGV",
    accountType: "COD_FEES",
    snapshotDate: "2026-12-10",
    path: "TOTAL/RESERVED/ACCOUNT_LEVEL_RESERVE",
    balanceType: "ACCOUNT_LEVEL_RESERVE",
    depth: 2,
    amountMinor: 0n,
    currency: "INR",
    lastUpdatedTime: null,
    fetchedAt: new Date("2026-12-10T04:00:00.000Z"),
  },
  {
    marketplaceId: "A21TJRUUN4KGV",
    accountType: "COD_FEES",
    snapshotDate: "2026-12-10",
    path: "TOTAL/RESERVED/DEFERRED",
    balanceType: "DEFERRED",
    depth: 2,
    amountMinor: 2388959n,
    currency: "INR",
    lastUpdatedTime: null,
    fetchedAt: new Date("2026-12-10T04:00:00.000Z"),
  },
  {
    marketplaceId: "A21TJRUUN4KGV",
    accountType: "ELECTRONIC_TRANSACTIONS",
    snapshotDate: "2026-12-10",
    path: "TOTAL",
    balanceType: "TOTAL",
    depth: 0,
    amountMinor: 4592105n,
    currency: "INR",
    lastUpdatedTime: null,
    fetchedAt: new Date("2026-12-10T04:00:00.000Z"),
  },
  {
    marketplaceId: "A21TJRUUN4KGV",
    accountType: "ELECTRONIC_TRANSACTIONS",
    snapshotDate: "2026-12-10",
    path: "TOTAL/AVAILABLE",
    balanceType: "AVAILABLE",
    depth: 1,
    amountMinor: 672136n,
    currency: "INR",
    lastUpdatedTime: null,
    fetchedAt: new Date("2026-12-10T04:00:00.000Z"),
  },
  {
    marketplaceId: "A21TJRUUN4KGV",
    accountType: "ELECTRONIC_TRANSACTIONS",
    snapshotDate: "2026-12-10",
    path: "TOTAL/RESERVED",
    balanceType: "RESERVED",
    depth: 1,
    amountMinor: 3919969n,
    currency: "INR",
    lastUpdatedTime: null,
    fetchedAt: new Date("2026-12-10T04:00:00.000Z"),
  },
  {
    marketplaceId: "A21TJRUUN4KGV",
    accountType: "ELECTRONIC_TRANSACTIONS",
    snapshotDate: "2026-12-10",
    path: "TOTAL/RESERVED/ACCOUNT_LEVEL_RESERVE",
    balanceType: "ACCOUNT_LEVEL_RESERVE",
    depth: 2,
    amountMinor: 0n,
    currency: "INR",
    lastUpdatedTime: null,
    fetchedAt: new Date("2026-12-10T04:00:00.000Z"),
  },
  {
    marketplaceId: "A21TJRUUN4KGV",
    accountType: "ELECTRONIC_TRANSACTIONS",
    snapshotDate: "2026-12-10",
    path: "TOTAL/RESERVED/DEFERRED",
    balanceType: "DEFERRED",
    depth: 2,
    amountMinor: 3919969n,
    currency: "INR",
    lastUpdatedTime: null,
    fetchedAt: new Date("2026-12-10T04:00:00.000Z"),
  },
];

describe("Phase 8 QA: December 2026 verification & edge-case scenarios", () => {
  it("reconciles the exact December 2026 monthly figures and balances", () => {
    const kpis = computeMonthlySummaryKpis([decCod, decElectronic]);
    expect(kpis.earnings).toEqual({ status: "available", amountMinor: 6308212n, currency: "INR" });
    expect(kpis.serviceChargesAndFees).toEqual({
      status: "available",
      amountMinor: -1607537n,
      currency: "INR",
    });
    expect(kpis.deductionsAndWithholdings).toEqual({
      status: "available",
      amountMinor: -26555n,
      currency: "INR",
    });
    expect(kpis.netProceeds).toEqual({
      status: "available",
      amountMinor: 4674120n,
      currency: "INR",
    });
    expect(6308212n - 1607537n - 26555n).toBe(4674120n);

    const overview = computeBalanceOverview(decBalances);
    expect(overview.total).toEqual({ status: "available", amountMinor: 7033059n, currency: "INR" });
    expect(overview.available).toEqual({
      status: "available",
      amountMinor: 724131n,
      currency: "INR",
    });
    expect(overview.reserved).toEqual({
      status: "available",
      amountMinor: 6308928n,
      currency: "INR",
    });
    expect(overview.deferred).toEqual({
      status: "available",
      amountMinor: 6308928n,
      currency: "INR",
    });

    const table = buildBalanceBreakdownTable(decBalances);
    expect(
      table.rows.find((r) => r.balanceType === "TOTAL")?.cells.map((c) => c.amountMinor),
    ).toEqual([2440954n, 4592105n]);
  });

  it("handles reimbursements and negative adjustments accurately", () => {
    const withAdjustment: StoredFinancialSummary = {
      ...decCod,
      netProceedsMinor: 1732359n,
      lines: [
        ...decCod.lines,
        {
          path: "ADJUSTMENTS",
          breakdownType: "ADJUSTMENTS",
          depth: 0,
          amountMinor: -10000n,
          currency: "INR",
        },
        {
          path: "ADJUSTMENTS/REIMBURSEMENTS",
          breakdownType: "REIMBURSEMENTS",
          depth: 1,
          amountMinor: -10000n,
          currency: "INR",
        },
      ],
    };

    const grouped = buildSummaryBreakdownGroups([withAdjustment, decElectronic]);
    const reimbursements = grouped.groups
      .find((g) => g.code === "AMAZON_SERVICE_CHARGES_AND_FEES")
      ?.rows.find((r) => r.code === "REIMBURSEMENTS");
    expect(reimbursements?.totalMinor).toBe(15350n);

    const adjGroup = grouped.groups.find((g) => g.code === "ADJUSTMENTS");
    expect(adjGroup?.kind).toBe("adjustment");
    expect(adjGroup?.totalMinor).toBe(-10000n);
  });

  it("distinguishes missing balance values, empty months, unavailable categories, and incomplete coverage", () => {
    // Month with no data
    expect(computeMonthlySummaryKpis([])).toEqual({
      earnings: { status: "unavailable", reason: "not_synced" },
      serviceChargesAndFees: { status: "unavailable", reason: "not_synced" },
      deductionsAndWithholdings: { status: "unavailable", reason: "not_synced" },
      netProceeds: { status: "unavailable", reason: "not_synced" },
    });

    // Missing balance values (no DEFERRED row) -> not_reported, never 0n
    const partialBalances = decBalances.filter((b) => b.balanceType !== "DEFERRED");
    expect(computeBalanceOverview(partialBalances).deferred).toEqual({
      status: "unavailable",
      reason: "not_reported",
    });

    // Incomplete December vs complete November triggers coverage warning
    const novFull: StoredFinancialSummary = {
      ...decElectronic,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
    };
    const cmp = computeMonthComparisons([decCod, decElectronic], [novFull], "2026-12", "2026-11");
    expect(cmp.coverageWarning).toContain("9 of 31 days");
    expect(cmp.coverageWarning).toContain("30 of 30 days");

    // Trend series flags partial month and historical navigation works across year boundaries
    const trend = buildMonthlyTrendSeries([
      { periodStart: "2026-12-01", summaries: [decCod, decElectronic] },
      { periodStart: "2026-11-01", summaries: [novFull] },
    ]);
    expect(trend.map((t) => [t.monthYm, t.isPartial])).toEqual([
      ["2026-11", false],
      ["2026-12", true],
    ]);
    expect(shiftMonth("2026-12", -1)).toBe("2026-11");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
  });
});
