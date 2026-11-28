import { ensureSellerAccount, listSkuCatalog, saveOrder, upsertSkuCost } from "@amazonxbaj/db";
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
});
