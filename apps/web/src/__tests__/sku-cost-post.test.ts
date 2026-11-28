import { afterEach, describe, expect, it, vi } from "vitest";
import { NETWORK_ERROR, postSkuCost } from "../components/sku-costs-table";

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
});
