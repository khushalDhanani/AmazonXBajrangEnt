import { ensureSellerAccount, saveOrder } from "@amazonxbaj/db";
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
        ? {
            username: "operator",
            exp: Math.floor(Date.now() / 1000) + 3600,
          }
        : null,
  };
});

import { GET } from "../app/api/orders/export/route";

describe("GET /api/orders/export", () => {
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

  it("rejects unauthenticated requests with 401", async () => {
    mockAuthenticated = false;
    const response = await GET(new Request("http://localhost/api/orders/export"));
    expect(response.status).toBe(401);
  });

  it("exports filtered orders as CSV scoped to the active seller account", async () => {
    if (!testDb) throw new Error("test database not initialized");
    const account = await ensureSellerAccount(testDb.db, "My store");
    for (const fixture of ORDER_FIXTURES) {
      await saveOrder(testDb.db, account.id, fixture);
    }

    const response = await GET(new Request("http://localhost/api/orders/export?status=UNSHIPPED"));
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("text/csv");

    const unshippedCount = ORDER_FIXTURES.filter(
      (o) => o.fulfillment?.fulfillmentStatus === "UNSHIPPED",
    ).length;
    expect(response.headers.get("X-Export-Count")).toBe(String(unshippedCount));

    const csv = await response.text();
    const lines = csv.trim().split("\n");
    expect(lines).toHaveLength(unshippedCount + 1);
  });
});
