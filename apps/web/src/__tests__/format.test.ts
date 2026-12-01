import { describe, expect, it } from "vitest";
import {
  formatCode,
  formatDateTime,
  formatINR,
  formatRelativeDeadline,
  formatStoredAmount,
  formatText,
  NOT_AVAILABLE,
} from "../lib/format";

describe("formatINR", () => {
  it("formats paise with Indian digit grouping and two decimals", () => {
    expect(formatINR(12345678)).toBe("₹1,23,456.78");
    expect(formatINR(0)).toBe("₹0.00");
    expect(formatINR(5)).toBe("₹0.05");
    expect(formatINR(100000000)).toBe("₹10,00,000.00");
  });

  it("shows negative amounts (refunds) with a minus sign", () => {
    expect(formatINR(-9999)).toBe("-₹99.99");
    expect(formatINR(-5n)).toBe("-₹0.05");
  });

  it("accepts bigint and integer strings, keeping precision beyond Number.MAX_SAFE_INTEGER", () => {
    expect(formatINR(12345678n)).toBe("₹1,23,456.78");
    expect(formatINR(" 12345678 ")).toBe("₹1,23,456.78");
    expect(formatINR("900719925474099399")).toBe("₹9,00,71,99,25,47,40,993.99");
  });

  it("rejects bad input instead of guessing", () => {
    expect(() => formatINR("12.34")).toThrow(RangeError);
    expect(() => formatINR("abc")).toThrow(RangeError);
    expect(() => formatINR("")).toThrow(RangeError);
    expect(() => formatINR(1.5)).toThrow(RangeError);
    expect(() => formatINR(Number.NaN)).toThrow(RangeError);
    expect(() => formatINR(Number.MAX_SAFE_INTEGER + 1)).toThrow(RangeError);
  });
});

describe("formatStoredAmount", () => {
  it("formats INR, and never shows missing data as zero", () => {
    expect(formatStoredAmount(94400n, "INR")).toBe("₹944.00");
    expect(formatStoredAmount(0n, "INR")).toBe("₹0.00");
    expect(formatStoredAmount(null, "INR")).toBe(NOT_AVAILABLE);
    expect(formatStoredAmount(100n, null)).toBe(NOT_AVAILABLE);
    expect(formatStoredAmount(100n, "USD")).toBe("Not available (USD)");
  });
});

describe("formatDateTime", () => {
  it("formats in Asia/Kolkata (UTC+05:30), including across midnight", () => {
    expect(formatDateTime("2026-11-27T08:00:00.000Z")).toBe("27 Nov 2026, 1:30 pm");
    expect(formatDateTime("2026-11-27T18:45:00Z")).toBe("28 Nov 2026, 12:15 am");
    expect(formatDateTime("2026-11-27T10:00:00+05:30")).toBe("27 Nov 2026, 10:00 am");
  });

  it("rejects an invalid timestamp", () => {
    expect(() => formatDateTime("not a date")).toThrow(RangeError);
  });
});

describe("formatRelativeDeadline", () => {
  const now = new Date("2026-11-27T12:00:00.000Z");

  it("flags overdue deadlines as danger", () => {
    expect(formatRelativeDeadline("2026-11-27T09:00:00.000Z", now)).toEqual({
      label: "Overdue by 3h",
      tone: "danger",
    });
    expect(formatRelativeDeadline("2026-11-25T11:00:00.000Z", now)).toEqual({
      label: "Overdue by 2d",
      tone: "danger",
    });
  });

  it("flags deadlines within 24 hours as warning, rounding down", () => {
    expect(formatRelativeDeadline("2026-11-27T17:00:00.000Z", now)).toEqual({
      label: "Due in 5h",
      tone: "warning",
    });
    expect(formatRelativeDeadline("2026-11-27T17:59:00.000Z", now).label).toBe("Due in 5h");
    expect(formatRelativeDeadline("2026-11-27T12:30:00.000Z", now).label).toBe("Due in <1h");
  });

  it("shows later deadlines in days as neutral", () => {
    expect(formatRelativeDeadline("2026-11-29T13:00:00.000Z", now)).toEqual({
      label: "Due in 2d",
      tone: "neutral",
    });
  });
});

describe("formatText", () => {
  it("shows stored values and a dash for missing ones", () => {
    expect(formatText("SHIPPED")).toBe("SHIPPED");
    expect(formatText(0)).toBe("0");
    expect(formatText(null)).toBe("—");
    expect(formatText("")).toBe("—");
  });
});

describe("formatCode", () => {
  it("turns an Amazon code into sentence case and keeps known acronyms", () => {
    expect(formatCode("COD_FEES")).toBe("COD fees");
    expect(formatCode("ACCOUNT_LEVEL_RESERVE")).toBe("Account level reserve");
    expect(formatCode("AMAZON_SERVICE_CHARGES_AND_FEES")).toBe("Amazon service charges and fees");
    expect(formatCode("FBA_AMAZON_FEES")).toBe("FBA Amazon fees");
    expect(formatCode("PRIME")).toBe("Prime");
  });

  it("ignores empty segments from leading, trailing or doubled underscores", () => {
    expect(formatCode("_TOTAL__TCS_")).toBe("Total TCS");
  });
});
