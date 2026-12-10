import { describe, expect, it } from "vitest";
import {
  buildOrdersCsv,
  formatChannelLabel,
  formatProgramLabel,
  formatRelativeAge,
} from "../components/orders/orders-labels";

describe("orders-labels", () => {
  it("formats fulfilment channels and program names into human-readable labels", () => {
    expect(formatChannelLabel("MERCHANT")).toBe("Seller (MFN)");
    expect(formatChannelLabel("AMAZON")).toBe("Amazon (FBA)");
    expect(formatChannelLabel(null)).toBe("—");

    expect(formatProgramLabel("PRIME")).toBe("Prime");
    expect(formatProgramLabel("AMAZON_EASY_SHIP")).toBe("Easy Ship");
    expect(formatProgramLabel("COD")).toBe("Cash on Delivery");
    expect(formatProgramLabel("CUSTOM_TAG")).toBe("Custom Tag");
  });

  it("formats deterministic relative age from nowIso", () => {
    const now = "2026-12-10T12:00:00.000Z";
    expect(formatRelativeAge("2026-12-10T11:59:30.000Z", now)).toBe("Just now");
    expect(formatRelativeAge("2026-12-10T11:45:00.000Z", now)).toBe("15m ago");
    expect(formatRelativeAge("2026-12-10T09:00:00.000Z", now)).toBe("3h ago");
    expect(formatRelativeAge("2026-12-08T12:00:00.000Z", now)).toBe("2d ago");
  });

  it("escapes CSV cells properly", () => {
    const csv = buildOrdersCsv([
      {
        orderId: "408-1234567-1234567",
        purchaseDate: "10 Dec 2026, 12:00 pm",
        itemsSummary: 'Cotton "Anarkali" Kurti, Blue',
        unitsLabel: "2",
        total: "₹1,299.00",
        status: "SHIPPED",
        channel: "Seller (MFN)",
        marketplace: "Amazon.in",
        trackingSummary: "TRK-1",
        lastUpdated: "10 Dec 2026, 1:00 pm",
      },
    ]);
    const lines = csv.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('"Cotton ""Anarkali"" Kurti, Blue"');
    expect(lines[1]).toContain('"₹1,299.00"');
  });
});
