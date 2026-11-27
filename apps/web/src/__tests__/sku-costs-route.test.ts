import { ensureSellerAccount, getSkuCostMapForAccount } from "@amazonxbaj/db";
import { createTestDatabase, type TestDatabase } from "@amazonxbaj/db/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let testDb: TestDatabase | null = null;

vi.mock("@/server/db", () => ({
  getDb: () => {
    if (!testDb) throw new Error("test database not initialized");
    return testDb.db;
  },
}));

import { POST } from "../app/api/sku-costs/route";

function jsonRequest(body: unknown): Request {
  return new Request("http://localhost/api/sku-costs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/sku-costs", () => {
  beforeEach(async (ctx) => {
    try {
      testDb = await createTestDatabase();
    } catch (error: unknown) {
      ctx.skip(
        `PostgreSQL unreachable (${error instanceof Error ? error.message : String(error)})`,
      );
    }
  });

  afterEach(async () => {
    await testDb?.drop();
    testDb = null;
  });

  it("saves COGS and packaging as exact integer paise and preserves null vs zero", async () => {
    if (!testDb) throw new Error("missing testDb");
    const account = await ensureSellerAccount(testDb.db, "My store");

    const res = await POST(
      jsonRequest({
        sellerAccountId: account.id,
        sku: "KURTI-RD-L",
        cogs: "300.50",
        packaging: "0",
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      sku: "KURTI-RD-L",
      cogsMinor: "30050",
      packagingMinor: "0",
      currency: "INR",
    });

    const clearRes = await POST(
      jsonRequest({
        sku: "KURTI-RD-L",
        cogs: "300.50",
        packaging: null,
      }),
    );
    expect(clearRes.status).toBe(200);
    const map = await getSkuCostMapForAccount(testDb.db, account.id);
    expect(map.get("KURTI-RD-L")?.packagingMinor).toBeNull();
  });

  it("rejects invalid payloads, negative amounts, and >2 decimals with 400", async () => {
    if (!testDb) throw new Error("missing testDb");
    await ensureSellerAccount(testDb.db, "My store");

    const badSku = await POST(jsonRequest({ sku: " ", cogs: "10", packaging: "5" }));
    expect(badSku.status).toBe(400);

    const badPrecision = await POST(jsonRequest({ sku: "SKU-1", cogs: "10.999", packaging: "5" }));
    expect(badPrecision.status).toBe(400);

    const badNegative = await POST(jsonRequest({ sku: "SKU-1", cogs: "-1", packaging: "5" }));
    expect(badNegative.status).toBe(400);

    const badType = await POST(jsonRequest({ sku: "SKU-1", cogs: 100, packaging: "5" }));
    expect(badType.status).toBe(400);
  });
});
