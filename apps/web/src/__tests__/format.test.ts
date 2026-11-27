import { describe, expect, it } from "vitest";
import { formatDateTime, formatMinorAmount, formatText, NOT_AVAILABLE } from "../lib/format.js";

describe("formatMinorAmount", () => {
  it("formats paise exactly with Indian digit grouping", () => {
    expect(formatMinorAmount(123456n, "INR")).toBe("₹1,234.56");
    expect(formatMinorAmount(1234567801n, "INR")).toBe("₹1,23,45,678.01");
    expect(formatMinorAmount(1n, "INR")).toBe("₹0.01");
    expect(formatMinorAmount(10n, "INR")).toBe("₹0.10");
  });

  it("keeps precision beyond Number.MAX_SAFE_INTEGER", () => {
    expect(formatMinorAmount(900719925474099399n, "INR")).toBe("₹9,00,71,99,25,47,40,993.99");
  });

  it("formats negative amounts, including those under one rupee", () => {
    expect(formatMinorAmount(-5000n, "INR")).toBe("-₹50.00");
    expect(formatMinorAmount(-1n, "INR")).toBe("-₹0.01");
  });

  it("shows zero as zero but missing data as not available", () => {
    expect(formatMinorAmount(0n, "INR")).toBe("₹0.00");
    expect(formatMinorAmount(null, "INR")).toBe(NOT_AVAILABLE);
    expect(formatMinorAmount(100n, null)).toBe(NOT_AVAILABLE);
  });
});

describe("formatDateTime", () => {
  it("converts UTC to Asia/Kolkata explicitly, including across midnight", () => {
    expect(formatDateTime(new Date("2026-11-27T18:45:00.000Z"))).toBe("28 Nov 2026, 00:15 IST");
    expect(formatDateTime(new Date("2026-11-20T08:00:00.000Z"))).toBe("20 Nov 2026, 13:30 IST");
  });

  it("shows a dash for a missing timestamp", () => {
    expect(formatDateTime(null)).toBe("—");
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
