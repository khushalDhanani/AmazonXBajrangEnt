import { describe, expect, it } from "vitest";
import {
  buildBalanceBreakdownCsv,
  buildCategoryReportCsv,
  buildMonthlyReportCsv,
  csvEscape,
  paiseToDecimalString,
  type SerializableBreakdownData,
} from "../components/finance-summary/csv-export";

describe("paiseToDecimalString & csvEscape", () => {
  it("formats positive, negative, zero, and null paise without float math", () => {
    expect(paiseToDecimalString(85025n)).toBe("850.25");
    expect(paiseToDecimalString("-12000")).toBe("-120.00");
    expect(paiseToDecimalString("0")).toBe("0.00");
    expect(paiseToDecimalString(null)).toBe("");
  });

  it("quotes CSV values containing commas, quotes, or newlines", () => {
    expect(csvEscape("simple")).toBe("simple");
    expect(csvEscape('hello, "world"')).toBe('"hello, ""world"""');
  });
});

describe("CSV report builders", () => {
  const sampleData: SerializableBreakdownData = {
    monthYm: "2026-11",
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    columns: [
      { accountType: "COD_FEES", label: "COD fees" },
      { accountType: "ELECTRONIC_TRANSACTIONS", label: "Electronic transactions" },
    ],
    groups: [
      {
        path: "EARNINGS",
        code: "EARNINGS",
        label: "Earnings",
        kind: "income",
        groupCells: [
          { accountType: "COD_FEES", amountMinor: "90000", currency: "INR" },
          { accountType: "ELECTRONIC_TRANSACTIONS", amountMinor: "200000", currency: "INR" },
        ],
        totalMinor: "290000",
        totalCurrency: "INR",
        rows: [
          {
            path: "EARNINGS/SALES",
            code: "SALES",
            label: "Sales",
            depth: 1,
            cells: [
              { accountType: "COD_FEES", amountMinor: "90000", currency: "INR" },
              { accountType: "ELECTRONIC_TRANSACTIONS", amountMinor: "200000", currency: "INR" },
            ],
            totalMinor: "290000",
            totalCurrency: "INR",
          },
        ],
      },
    ],
    netProceeds: {
      cells: [
        { accountType: "COD_FEES", amountMinor: "90000", currency: "INR" },
        { accountType: "ELECTRONIC_TRANSACTIONS", amountMinor: "200000", currency: "INR" },
      ],
      totalMinor: "290000",
      totalCurrency: "INR",
    },
  };

  it("builds full monthly report CSV with actual source values", () => {
    const csv = buildMonthlyReportCsv(sampleData);
    const lines = csv.split("\n");
    expect(lines[0]).toBe(
      "Month,Period Start,Period End,Group,Category,Amazon Code,Type,COD fees,Electronic transactions,Total,Currency",
    );
    expect(lines[1]).toBe(
      "2026-11,2026-11-01,2026-11-30,Earnings,Sales,SALES,income,900.00,2000.00,2900.00,INR",
    );
    expect(lines[3]).toBe(
      "2026-11,2026-11-01,2026-11-30,Net proceeds,Amazon-reported net proceeds,NET_PROCEEDS,net,900.00,2000.00,2900.00,INR",
    );
  });

  it("builds category-wise report CSV and balance breakdown CSV", () => {
    const catCsv = buildCategoryReportCsv("2026-11", sampleData.columns, sampleData.groups);
    expect(catCsv.split("\n")).toHaveLength(2);

    const balCsv = buildBalanceBreakdownCsv("2026-12-01", {
      columns: [{ accountType: "COD_FEES", label: "COD fees" }],
      rows: [
        {
          balanceType: "TOTAL",
          label: "Total account balance",
          depth: 0,
          cells: [{ accountType: "COD_FEES", amountMinor: 125075n, currency: "INR" }],
          totalMinor: 125075n,
          totalCurrency: "INR",
        },
      ],
    });
    expect(balCsv.split("\n")[1]).toBe(
      "2026-12-01,Total account balance,TOTAL,1250.75,1250.75,INR",
    );
  });
});
