import { describe, expect, it } from "vitest";
import {
  financeHref,
  formatPaiseInput,
  hasActiveFinanceFilters,
  parseFinancePageState,
  parseInrInput,
  toFinanceOrdersQuery,
} from "../lib/finance-query";
import { DEFAULT_PAGE_SIZE } from "../lib/orders-query";

describe("parseFinancePageState", () => {
  it("defaults to all statuses, page 1 and default page size", () => {
    const state = parseFinancePageState({});
    expect(state).toEqual({
      from: null,
      to: null,
      status: "all",
      q: null,
      page: 1,
      size: DEFAULT_PAGE_SIZE,
    });
    expect(hasActiveFinanceFilters(state)).toBe(false);
  });

  it("parses valid parameters and falls back safely on invalid ones", () => {
    const valid = parseFinancePageState({
      from: "2026-11-10",
      to: "2026-11-20",
      status: "settled",
      q: "  KURTI  ",
      page: "2",
      size: "25",
    });
    expect(valid).toEqual({
      from: "2026-11-10",
      to: "2026-11-20",
      status: "settled",
      q: "KURTI",
      page: 2,
      size: 25,
    });
    expect(hasActiveFinanceFilters(valid)).toBe(true);

    const invalid = parseFinancePageState({
      from: "2026-02-30",
      // The removed "Missing SKU costs" filter now falls back to all orders.
      status: "missing_costs",
      page: "0",
      size: "999",
    });
    expect(invalid).toMatchObject({
      from: null,
      status: "all",
      page: 1,
      size: DEFAULT_PAGE_SIZE,
    });
  });

  it("converts IST dates to UTC query bounds and builds minimal URLs", () => {
    const state = parseFinancePageState({
      tab: "costs",
      from: "2026-11-01",
      status: "pending",
      page: "2",
    });
    expect(toFinanceOrdersQuery(state)).toMatchObject({
      createdFrom: new Date("2026-10-31T18:30:00.000Z"),
      financeStatus: "pending",
      limit: DEFAULT_PAGE_SIZE,
      offset: DEFAULT_PAGE_SIZE,
    });
    // The removed SKU costs tab param is ignored (SKU Costs is its own page now).
    expect(financeHref(state)).toBe("/finance?from=2026-11-01&status=pending&page=2");
    expect(financeHref(parseFinancePageState({}))).toBe("/finance");
  });
});

describe("parseInrInput and formatPaiseInput", () => {
  it("treats blank/null as null (distinct from zero) and converts valid rupees to exact paise", () => {
    expect(parseInrInput(null, "COGS")).toEqual({ ok: true, minor: null });
    expect(parseInrInput("   ", "COGS")).toEqual({ ok: true, minor: null });
    expect(parseInrInput("0", "Packaging")).toEqual({ ok: true, minor: 0n });
    expect(parseInrInput("0.00", "Packaging")).toEqual({ ok: true, minor: 0n });
    expect(parseInrInput("150.75", "COGS")).toEqual({ ok: true, minor: 15075n });
    expect(parseInrInput("19.99", "COGS")).toEqual({ ok: true, minor: 1999n });
  });

  it("rejects negative values, >2 decimal places, and non-numeric strings", () => {
    expect(parseInrInput("-10", "COGS").ok).toBe(false);
    expect(parseInrInput("10.123", "COGS").ok).toBe(false);
    expect(parseInrInput("abc", "COGS").ok).toBe(false);
  });

  it("formats bigint paise back into editable decimal rupee strings", () => {
    expect(formatPaiseInput(null)).toBe("");
    expect(formatPaiseInput(0n)).toBe("0.00");
    expect(formatPaiseInput(15005n)).toBe("150.05");
  });
});
