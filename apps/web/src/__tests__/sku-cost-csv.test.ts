import { describe, expect, it } from "vitest";
import {
  buildSkuCostCsvExport,
  buildSkuCostCsvTemplate,
  parseSkuCostCsv,
} from "../lib/sku-cost-csv";

describe("parseSkuCostCsv", () => {
  it("parses quoted cells, CRLF and a BOM; blank cells are left out (unchanged)", () => {
    const csv =
      '﻿sku,cogs,packing,gst_percent,gst_mode\r\n"PILLOW, BLUE",250.50,,18,Exclusive\r\nSKU-B,,5,,\r\n';
    expect(parseSkuCostCsv(csv)).toEqual({
      ok: true,
      rows: [
        { sku: "PILLOW, BLUE", cogs: "250.50", gstRate: "18", gstMode: "exclusive" },
        { sku: "SKU-B", packing: "5" },
      ],
    });
  });

  it("accepts a subset of columns", () => {
    expect(parseSkuCostCsv("sku,gst_mode\nSKU-A,inclusive")).toEqual({
      ok: true,
      rows: [{ sku: "SKU-A", gstMode: "inclusive" }],
    });
  });

  it("rejects the whole file on any invalid row, listing each problem with its line", () => {
    const result = parseSkuCostCsv(
      [
        "sku,cogs,packing,gst_percent,gst_mode",
        "SKU-A,1.234,,,",
        "SKU-B,,,101,",
        "SKU-C,,,,both",
        "SKU-D,,,,",
        "SKU-E,1",
        "SKU-F,1,,,",
        "SKU-F,2,,,",
      ].join("\n"),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual([
      "Line 2: COGS must be a non-negative INR amount with at most 2 decimal places",
      "Line 3: GST % must be between 0 and 100",
      "Line 4: GST mode must be inclusive or exclusive",
      "Line 5: No values to save (all cells blank)",
      "Line 6: expected 5 cells, found 2",
      "Line 8: SKU SKU-F appears more than once",
    ]);
  });

  it("parses effective_from and rejects the file on a bad or future date", () => {
    expect(parseSkuCostCsv("sku,cogs,effective_from\nSKU-A,10,2026-05-01\nSKU-B,20,")).toEqual({
      ok: true,
      rows: [
        { sku: "SKU-A", cogs: "10", effectiveFrom: "2026-05-01" },
        { sku: "SKU-B", cogs: "20" },
      ],
    });
    expect(
      parseSkuCostCsv("sku,cogs,effective_from\nSKU-A,10,01/05/2026\nSKU-B,20,2999-01-01"),
    ).toEqual({
      ok: false,
      errors: [
        "Line 2: Effective date must be a date as YYYY-MM-DD",
        "Line 3: Effective date must be today or earlier",
      ],
    });
  });

  it("rejects bad headers and empty files", () => {
    expect(parseSkuCostCsv("")).toEqual({ ok: false, errors: ["The file is empty"] });
    expect(parseSkuCostCsv("cogs,price\n1,2")).toEqual({
      ok: false,
      errors: ["Unknown column(s): price", "Missing required column: sku"],
    });
    expect(parseSkuCostCsv("sku,cogs")).toEqual({ ok: false, errors: ["No data rows"] });
  });
});

describe("CSV template and export", () => {
  it("builds a valid blank CSV template", () => {
    expect(buildSkuCostCsvTemplate()).toBe(
      "sku,cogs,packing,gst_percent,gst_mode,effective_from\n",
    );
  });

  it("exports saved values in re-importable CSV format and escapes commas/quotes", () => {
    const csv = buildSkuCostCsvExport([
      {
        sku: "PILLOW, BLUE",
        cogsInput: "250.50",
        packingInput: "",
        gstRateInput: "18.00",
        gstMode: "exclusive",
      },
      {
        sku: "SKU-ZERO",
        cogsInput: "0.00",
        packingInput: "0.00",
        gstRateInput: "0.00",
        gstMode: "inclusive",
      },
    ]);
    expect(csv).toBe(
      [
        "sku,cogs,packing,gst_percent,gst_mode,effective_from",
        '"PILLOW, BLUE",250.50,,18.00,exclusive,',
        "SKU-ZERO,0.00,0.00,0.00,inclusive,",
      ].join("\n") + "\n",
    );
    expect(parseSkuCostCsv(csv)).toEqual({
      ok: true,
      rows: [
        { sku: "PILLOW, BLUE", cogs: "250.50", gstRate: "18.00", gstMode: "exclusive" },
        {
          sku: "SKU-ZERO",
          cogs: "0.00",
          packing: "0.00",
          gstRate: "0.00",
          gstMode: "inclusive",
        },
      ],
    });
  });
});
