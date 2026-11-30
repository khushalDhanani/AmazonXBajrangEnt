import {
  ensureSellerAccount,
  listSkuCatalog,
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

import { POST } from "../app/api/sku-costs/bulk/route";

function jsonRequest(body: unknown): Request {
  return new Request("http://localhost/api/sku-costs/bulk", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/sku-costs/bulk (synthetic test fixtures)", () => {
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
    const body = JSON.stringify({ rows: [{ sku: "KURTI-RD-L", cogs: "100" }] });
    const post = (headers: Record<string, string>) =>
      POST(new Request("http://localhost/api/sku-costs/bulk", { method: "POST", headers, body }));
    expect((await post({ "content-type": "text/plain", origin: "http://localhost" })).status).toBe(
      415,
    );
    expect(
      (await post({ "content-type": "application/json", origin: "https://evil.example" })).status,
    ).toBe(403);
    expect((await post({ "content-type": "application/json" })).status).toBe(403);
    // zod rejects a body of the wrong shape with the first problem's message.
    expect(
      ((await (await POST(jsonRequest({ rows: [] }))).json()) as { error: string }).error,
    ).toBe("rows must be an array of 1 to 2000 items");
  });

  it("saves known SKUs as exact paise and basis points, leaving blank fields unchanged", async () => {
    if (!testDb) throw new Error("missing testDb");
    const account = await ensureSellerAccount(testDb.db, "My store");
    for (const order of ORDER_FIXTURES) await saveOrder(testDb.db, account.id, order);
    await upsertSkuCost(testDb.db, {
      sellerAccountId: account.id,
      sku: "KURTI-BL-M",
      cogsMinor: 25000n,
      gstMode: "inclusive",
    });

    const res = await POST(
      jsonRequest({
        sellerAccountId: account.id,
        rows: [
          { sku: "KURTI-BL-M", packing: "19.99", gstRate: "12.5", cogs: "" },
          { sku: "STOLE-BG-OS", cogs: "150", gstMode: "exclusive" },
        ],
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, saved: 2 });
    const rows = new Map((await listSkuCatalog(testDb.db)).rows.map((r) => [r.sku, r]));
    expect(rows.get("KURTI-BL-M")).toMatchObject({
      cogsMinor: 25000n,
      packagingMinor: 1999n,
      gstRateBp: 1250,
      gstMode: "inclusive",
    });
    expect(rows.get("STOLE-BG-OS")).toMatchObject({
      cogsMinor: 15000n,
      packagingMinor: null,
      gstMode: "exclusive",
    });
  });

  it("saves nothing when any row is invalid or names an unknown SKU", async () => {
    if (!testDb) throw new Error("missing testDb");
    const account = await ensureSellerAccount(testDb.db, "My store");
    for (const order of ORDER_FIXTURES) await saveOrder(testDb.db, account.id, order);

    const invalid = await POST(
      jsonRequest({
        sellerAccountId: account.id,
        rows: [
          { sku: "STOLE-BG-OS", cogs: "150" },
          { sku: "KURTI-BL-M", gstRate: "18.123" },
        ],
      }),
    );
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({
      errors: ["Row 2: GST % must be a number with at most 2 decimal places"],
    });

    const unknown = await POST(
      jsonRequest({
        sellerAccountId: account.id,
        rows: [
          { sku: "STOLE-BG-OS", cogs: "150" },
          { sku: "NOT-AN-AMAZON-SKU", cogs: "1" },
        ],
      }),
    );
    expect(unknown.status).toBe(400);
    expect(((await unknown.json()) as { error: string }).error).toContain("NOT-AN-AMAZON-SKU");

    const stole = (await listSkuCatalog(testDb.db)).rows.find((r) => r.sku === "STOLE-BG-OS");
    expect(stole?.cogsMinor).toBeNull();

    for (const body of [
      { sellerAccountId: "x", rows: [{ sku: "STOLE-BG-OS", cogs: "1" }] },
      { sellerAccountId: account.id, rows: [] },
      { sellerAccountId: account.id, rows: [{ sku: "STOLE-BG-OS", cogs: 1 }] },
      { sellerAccountId: account.id, rows: [{ sku: "STOLE-BG-OS" }] },
    ]) {
      expect((await POST(jsonRequest(body))).status).toBe(400);
    }

    const other = await ensureSellerAccount(testDb.db, "Other store");
    expect(
      (
        await POST(
          jsonRequest({ sellerAccountId: other.id, rows: [{ sku: "STOLE-BG-OS", cogs: "1" }] }),
        )
      ).status,
    ).toBe(403);

    mockAuthenticated = false;
    expect((await POST(jsonRequest({ rows: [{ sku: "STOLE-BG-OS", cogs: "1" }] }))).status).toBe(
      401,
    );
  });

  it("saves a dated row as a version from that date and keeps the current cost", async () => {
    if (!testDb) throw new Error("missing testDb");
    const account = await ensureSellerAccount(testDb.db, "My store");
    for (const order of ORDER_FIXTURES) await saveOrder(testDb.db, account.id, order);
    await upsertSkuCost(testDb.db, {
      sellerAccountId: account.id,
      sku: "KURTI-BL-M",
      cogsMinor: 25000n,
    });

    const res = await POST(
      jsonRequest({
        sellerAccountId: account.id,
        rows: [{ sku: "KURTI-BL-M", cogs: "100", effectiveFrom: "2026-05-01" }],
      }),
    );
    expect(res.status).toBe(200);
    const dated = (await testDb.db.select().from(skuCostVersions)).find(
      (v) => v.cogsMinor === 10000n,
    );
    expect(dated?.effectiveFrom.toISOString()).toBe("2026-04-30T18:30:00.000Z");
    const current = (await listSkuCatalog(testDb.db)).rows.find((r) => r.sku === "KURTI-BL-M");
    expect(current?.cogsMinor).toBe(25000n);
  });
});
