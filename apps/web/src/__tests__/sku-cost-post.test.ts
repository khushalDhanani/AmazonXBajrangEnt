import { afterEach, describe, expect, it, vi } from "vitest";
import { NETWORK_ERROR, postSkuCost } from "../components/sku-costs-table";
import { resolveCostVersionForDay, type SkuCostVersionItem } from "../lib/sku-cost-api";

describe("postSkuCost", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns an error result instead of throwing when the request cannot be sent", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockRejectedValue(new TypeError("Failed to fetch")),
    );
    await expect(
      postSkuCost({ sku: "SYNTHETIC-SKU", cogs: "10", packaging: null }),
    ).resolves.toEqual({ ok: false, error: NETWORK_ERROR });
  });

  it("returns the server's error message on a failed response", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          Response.json({ error: "SKU must be between 1 and 128 characters" }, { status: 400 }),
        ),
    );
    await expect(postSkuCost({ sku: "", cogs: null, packaging: null })).resolves.toEqual({
      ok: false,
      error: "SKU must be between 1 and 128 characters",
    });
  });

  it("returns today's cost from a successful save", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
        Response.json({
          ok: true,
          sku: "SYNTHETIC-SKU",
          cogsMinor: "25000",
          packagingMinor: null,
          gstRateBp: 1800,
          gstMode: "exclusive",
        }),
      ),
    );
    await expect(
      postSkuCost({
        sku: "SYNTHETIC-SKU",
        cogs: "100",
        packaging: null,
        effectiveFrom: "2026-05-01",
      }),
    ).resolves.toEqual({
      ok: true,
      current: { cogsMinor: "25000", packagingMinor: null, gstRateBp: 1800, gstMode: "exclusive" },
    });
  });
});

describe("resolveCostVersionForDay", () => {
  const versions: SkuCostVersionItem[] = [
    {
      id: "v2",
      cogsMinor: "25000",
      packagingMinor: "1500",
      gstRateBp: 1800,
      gstMode: "exclusive",
      currency: "INR",
      effectiveFrom: "2026-06-01T00:00:00.000Z",
      createdAt: "2026-06-01T00:00:00.000Z",
    },
    {
      id: "v1",
      cogsMinor: "10000",
      packagingMinor: "1000",
      gstRateBp: 1200,
      gstMode: "inclusive",
      currency: "INR",
      effectiveFrom: "2026-03-01T00:00:00.000Z",
      createdAt: "2026-03-01T00:00:00.000Z",
    },
  ];

  it("picks the version in force on the selected IST day", () => {
    expect(resolveCostVersionForDay(versions, "2026-05-15")?.id).toBe("v1");
    expect(resolveCostVersionForDay(versions, "2026-06-01")?.id).toBe("v2");
    expect(resolveCostVersionForDay(versions, "2026-07-01")?.id).toBe("v2");
  });

  it("falls back to the earliest version for orders before the first version", () => {
    expect(resolveCostVersionForDay(versions, "2025-12-01")?.id).toBe("v1");
  });

  it("returns null for empty versions or invalid dates", () => {
    expect(resolveCostVersionForDay([], "2026-05-15")).toBeNull();
    expect(resolveCostVersionForDay(versions, "not-a-date")).toBeNull();
  });
});
