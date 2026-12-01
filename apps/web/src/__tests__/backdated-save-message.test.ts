// Synthetic SKU cost values only.
import { describe, expect, it } from "vitest";
import { backdatedSaveMessage } from "../components/order-detail/item-cost-form";

const may1 = new Date("2026-05-01T00:00:00+05:30");
const sent = {
  cogsMinor: "10000",
  packagingMinor: null,
  gstRateBp: 1800,
  gstMode: "exclusive" as const,
};

describe("backdatedSaveMessage", () => {
  it("says today's cost is now the saved values when the API returned exactly what was sent", () => {
    expect(backdatedSaveMessage(may1, sent, { ...sent })).toBe(
      "Saved from 1 May 2026, 12:00 am: COGS ₹100.00, packing Not set, GST 18.00% exclusive. " +
        "Today's cost is now: COGS ₹100.00, packing Not set, GST 18.00% exclusive.",
    );
  });

  it("says today's cost is unchanged when any field differs from what was sent", () => {
    const current = {
      cogsMinor: "25000",
      packagingMinor: "500",
      gstRateBp: 1800,
      gstMode: "exclusive" as const,
    };
    expect(backdatedSaveMessage(may1, sent, current)).toBe(
      "Saved from 1 May 2026, 12:00 am: COGS ₹100.00, packing Not set, GST 18.00% exclusive. " +
        "Today's cost is unchanged: COGS ₹250.00, packing ₹5.00, GST 18.00% exclusive.",
    );
    // One differing field is enough.
    expect(backdatedSaveMessage(may1, sent, { ...sent, gstMode: null })).toContain("is unchanged");
  });
});
