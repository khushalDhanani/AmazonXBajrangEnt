import {
  ensureSellerAccount,
  getSkuCostMapForAccount,
  saveOrder,
  skuCostVersions,
  upsertSkuCost,
} from "@amazonxbaj/db";
import { createTestDatabase, type TestDatabase } from "@amazonxbaj/db/testing";
import { ORDER_FIXTURES } from "@amazonxbaj/shared/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let testDb: TestDatabase | null = null;
let mockAuthenticated = true;

vi.mock("@/server/db", () => ({
  getDb: () => {
    if (!testDb) throw new Error("test database not initialized");
    return testDb.db;
  },
}));

vi.mock("@/server/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../server/session")>();
  return {
    ...actual,
    requireApiSession: async () =>
      mockAuthenticated
        ? { username: "operator", exp: Math.floor(Date.now() / 1000) + 3600 }
        : null,
  };
});

import { POST } from "../app/api/sku-costs/route";

function jsonRequest(body: unknown): Request {
  return new Request("http://localhost/api/sku-costs", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/sku-costs", () => {
  beforeEach(async (ctx) => {
    mockAuthenticated = true;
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

  it("rejects non-JSON and cross-origin writes before reading the body", async () => {
    if (!testDb) throw new Error("missing testDb");
    await ensureSellerAccount(testDb.db, "My store");
    const body = JSON.stringify({ sku: "KURTI-RD-L", cogs: "100", packaging: "5" });
    const post = (headers: Record<string, string>) =>
      POST(new Request("http://localhost/api/sku-costs", { method: "POST", headers, body }));
    expect((await post({ "content-type": "text/plain", origin: "http://localhost" })).status).toBe(
      415,
    );
    expect(
      (await post({ "content-type": "application/json", origin: "https://evil.example" })).status,
    ).toBe(403);
    expect((await post({ "content-type": "application/json" })).status).toBe(403);
    // zod rejects a body of the wrong shape with the first problem's message.
    expect(((await (await POST(jsonRequest({ sku: 5 }))).json()) as { error: string }).error).toBe(
      "SKU must be between 1 and 128 characters",
    );
    expect((await POST(jsonRequest({ sku: "KURTI-RD-L", gstMode: "both" }))).status).toBe(400);
  });

  it("saves COGS and packaging as exact integer paise and preserves null vs zero", async () => {
    if (!testDb) throw new Error("missing testDb");
    const account = await ensureSellerAccount(testDb.db, "My store");
    // Synthetic order fixtures make their SKUs (e.g. KURTI-RD-L) known Amazon SKUs.
    for (const order of ORDER_FIXTURES) await saveOrder(testDb.db, account.id, order);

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

  it("saves GST % as basis points and GST mode, and keeps them when the keys are omitted", async () => {
    if (!testDb) throw new Error("missing testDb");
    const account = await ensureSellerAccount(testDb.db, "My store");
    // Synthetic order fixtures make their SKUs (e.g. KURTI-RD-L) known Amazon SKUs.
    for (const order of ORDER_FIXTURES) await saveOrder(testDb.db, account.id, order);
    const base = { sellerAccountId: account.id, sku: "STOLE-BG-OS", cogs: "100", packaging: "5" };

    const saved = await POST(jsonRequest({ ...base, gstRate: "12.5", gstMode: "exclusive" }));
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ gstRateBp: 1250, gstMode: "exclusive" });

    // The SKU costs tab omits the GST keys: saved GST stays as it was.
    const kept = await POST(jsonRequest(base));
    expect(await kept.json()).toMatchObject({ gstRateBp: 1250, gstMode: "exclusive" });

    // Explicit null clears them (blank input), never zero.
    const cleared = await POST(jsonRequest({ ...base, gstRate: null, gstMode: null }));
    expect(await cleared.json()).toMatchObject({ gstRateBp: null, gstMode: null });
    const stored = (await getSkuCostMapForAccount(testDb.db, account.id)).get("STOLE-BG-OS");
    expect(stored?.gstRateBp).toBeNull();

    for (const bad of [
      { gstRate: "101" },
      { gstRate: "18.123" },
      { gstRate: 18 },
      { gstMode: "both" },
    ]) {
      const res = await POST(jsonRequest({ ...base, ...bad }));
      expect(res.status).toBe(400);
    }
  });

  it("rejects a SKU Amazon never returned with 400 and saves nothing", async () => {
    if (!testDb) throw new Error("missing testDb");
    const account = await ensureSellerAccount(testDb.db, "My store");
    for (const order of ORDER_FIXTURES) await saveOrder(testDb.db, account.id, order);

    const res = await POST(
      jsonRequest({
        sellerAccountId: account.id,
        sku: "NOT-AN-AMAZON-SKU",
        cogs: "10",
        packaging: "1",
      }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "SKU not found in Amazon data: NOT-AN-AMAZON-SKU" });
    expect((await getSkuCostMapForAccount(testDb.db, account.id)).has("NOT-AN-AMAZON-SKU")).toBe(
      false,
    );
  });

  it("rejects unauthenticated requests with 401 and mismatched sellerAccountId with 403", async () => {
    if (!testDb) throw new Error("missing testDb");
    await ensureSellerAccount(testDb.db, "My store");
    const other = await ensureSellerAccount(testDb.db, "Other store");

    const forbidden = await POST(
      jsonRequest({ sellerAccountId: other.id, sku: "KURTI-RD-L", cogs: "100", packaging: "5" }),
    );
    expect(forbidden.status).toBe(403);

    mockAuthenticated = false;
    const unauth = await POST(jsonRequest({ sku: "KURTI-RD-L", cogs: "100", packaging: "5" }));
    expect(unauth.status).toBe(401);
  });

  it("rejects a malformed or future effective date with 400 and saves nothing", async () => {
    if (!testDb) throw new Error("missing testDb");
    const account = await ensureSellerAccount(testDb.db, "My store");
    for (const order of ORDER_FIXTURES) await saveOrder(testDb.db, account.id, order);
    const cases: [unknown, string][] = [
      ["2026-13-01", "Effective date must be a date as YYYY-MM-DD"],
      ["01/05/2026", "Effective date must be a date as YYYY-MM-DD"],
      ["2999-01-01", "Effective date must be today or earlier"],
    ];
    for (const [effectiveFrom, error] of cases) {
      const res = await POST(jsonRequest({ sku: "KURTI-RD-L", cogs: "100", effectiveFrom }));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error });
    }
    expect((await getSkuCostMapForAccount(testDb.db, account.id)).size).toBe(0);
    const ok = await POST(
      jsonRequest({ sku: "KURTI-RD-L", cogs: "100", effectiveFrom: "2026-05-01" }),
    );
    expect(ok.status).toBe(200);
  });

  it("passes a dated save to the database as a version from that date, keeping the current cost", async () => {
    if (!testDb) throw new Error("missing testDb");
    const account = await ensureSellerAccount(testDb.db, "My store");
    for (const order of ORDER_FIXTURES) await saveOrder(testDb.db, account.id, order);
    await upsertSkuCost(testDb.db, {
      sellerAccountId: account.id,
      sku: "KURTI-RD-L",
      cogsMinor: 25000n,
    });

    const res = await POST(
      jsonRequest({ sku: "KURTI-RD-L", cogs: "100", packaging: null, effectiveFrom: "2026-05-01" }),
    );
    expect(res.status).toBe(200);
    const dated = (await testDb.db.select().from(skuCostVersions)).find(
      (v) => v.cogsMinor === 10000n,
    );
    expect(dated?.effectiveFrom.toISOString()).toBe("2026-04-30T18:30:00.000Z");
    expect(
      (await getSkuCostMapForAccount(testDb.db, account.id)).get("KURTI-RD-L")?.cogsMinor,
    ).toBe(25000n);
  });
});
