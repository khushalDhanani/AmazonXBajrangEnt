import { describe, expect, it } from "vitest";
import {
  computeSkuOverviewCounts,
  formatListingStatus,
  getSkuConfigStatus,
  getSkuStatusPresentation,
  matchesSkuOverviewFilter,
  type SkuCostConfigInput,
} from "../lib/sku-cost-status";

function row(overrides: Partial<SkuCostConfigInput> = {}): SkuCostConfigInput {
  return {
    cogsInput: "100.00",
    packingInput: "10.00",
    gstRateInput: "18.00",
    gstMode: "exclusive",
    ...overrides,
  };
}

describe("getSkuConfigStatus", () => {
  it("classifies a fully populated row as complete", () => {
    expect(getSkuConfigStatus(row())).toBe("complete");
    expect(getSkuStatusPresentation(row())).toEqual({
      status: "complete",
      label: "Complete",
      tone: "success",
    });
  });

  it("treats intentional zero values as set, never missing", () => {
    const zeroRow = row({
      cogsInput: "0.00",
      packingInput: "0",
      gstRateInput: "0.00",
      gstMode: "inclusive",
    });
    expect(getSkuConfigStatus(zeroRow)).toBe("complete");
  });

  it("classifies missing COGS when packing and GST are set", () => {
    const missingCogs = row({ cogsInput: "" });
    expect(getSkuConfigStatus(missingCogs)).toBe("missing_cogs");
    expect(getSkuStatusPresentation(missingCogs).label).toBe("Missing COGS");
  });

  it("classifies missing packing when COGS and GST are set", () => {
    const missingPacking = row({ packingInput: "" });
    expect(getSkuConfigStatus(missingPacking)).toBe("missing_packing");
    expect(getSkuStatusPresentation(missingPacking).label).toBe("Missing packing");
  });

  it("classifies missing GST when COGS and packing are set", () => {
    expect(getSkuConfigStatus(row({ gstRateInput: "" }))).toBe("missing_gst");
    expect(getSkuConfigStatus(row({ gstMode: null }))).toBe("missing_gst");
    expect(getSkuStatusPresentation(row({ gstMode: null })).label).toBe("Missing GST");
  });

  it("classifies multiple missing fields as multiple_missing", () => {
    const emptyRow = row({ cogsInput: "", packingInput: "", gstRateInput: "", gstMode: null });
    expect(getSkuConfigStatus(emptyRow)).toBe("multiple_missing");
    expect(getSkuStatusPresentation(emptyRow).label).toBe("Multiple missing fields");
  });

  it("classifies invalid saved values as invalid configuration", () => {
    expect(getSkuConfigStatus(row({ cogsInput: "-5" }))).toBe("invalid");
    expect(getSkuConfigStatus(row({ packingInput: "10.123" }))).toBe("invalid");
    expect(getSkuConfigStatus(row({ gstRateInput: "105" }))).toBe("invalid");
    expect(getSkuConfigStatus(row({ gstMode: "unknown" }))).toBe("invalid");
    expect(getSkuStatusPresentation(row({ gstRateInput: "105" })).label).toBe(
      "Invalid configuration",
    );
  });
});

describe("computeSkuOverviewCounts and filtering", () => {
  const sample: SkuCostConfigInput[] = [
    row(), // complete
    row({ cogsInput: "0", packingInput: "0", gstRateInput: "0", gstMode: "exclusive" }), // complete
    row({ cogsInput: "" }), // missing COGS only
    row({ packingInput: "" }), // missing packing only
    row({ gstRateInput: "" }), // missing GST only
    row({ cogsInput: "", packingInput: "", gstRateInput: "", gstMode: null }), // multiple missing (both COGS and packing unset)
    row({ gstRateInput: "150" }), // invalid
  ];

  it("counts complete + needsAttention === total, and missingCogs / missingPacking match actual unset rows", () => {
    const counts = computeSkuOverviewCounts(sample);
    expect(counts).toEqual({
      total: 7,
      complete: 2,
      needsAttention: 5,
      missingCogs: 2,
      missingPacking: 2,
    });
    expect(counts.complete + counts.needsAttention).toBe(counts.total);
  });

  it("filters rows consistently with summary card counts", () => {
    expect(sample.filter((r) => matchesSkuOverviewFilter(r, "all"))).toHaveLength(7);
    expect(sample.filter((r) => matchesSkuOverviewFilter(r, "complete"))).toHaveLength(2);
    expect(sample.filter((r) => matchesSkuOverviewFilter(r, "needs_attention"))).toHaveLength(5);
    expect(sample.filter((r) => matchesSkuOverviewFilter(r, "not_set"))).toHaveLength(5);
    expect(sample.filter((r) => matchesSkuOverviewFilter(r, "missing_cogs"))).toHaveLength(2);
    expect(sample.filter((r) => matchesSkuOverviewFilter(r, "missing_packing"))).toHaveLength(2);
    expect(sample.filter((r) => matchesSkuOverviewFilter(r, "missing_gst"))).toHaveLength(1);
    expect(sample.filter((r) => matchesSkuOverviewFilter(r, "multiple_missing"))).toHaveLength(1);
    expect(sample.filter((r) => matchesSkuOverviewFilter(r, "invalid"))).toHaveLength(1);
  });
});

describe("formatListingStatus", () => {
  it("returns null when listing statuses are unavailable", () => {
    expect(formatListingStatus(null)).toBeNull();
  });

  it("maps BUYABLE and DISCOVERABLE while preserving raw codes", () => {
    expect(formatListingStatus(["BUYABLE", "DISCOVERABLE"])).toEqual({
      label: "Buyable, Discoverable",
      raw: "BUYABLE, DISCOVERABLE",
    });
  });

  it("handles empty status arrays and unknown statuses without inventing labels", () => {
    expect(formatListingStatus([])).toEqual({
      label: "No status returned",
      raw: null,
    });
    expect(formatListingStatus(["CUSTOM_STATUS"])).toEqual({
      label: "CUSTOM_STATUS",
      raw: null,
    });
  });
});
