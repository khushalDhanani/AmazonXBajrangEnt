import { ensureSellerAccount, saveOrder } from "@amazonxbaj/db";
import { createTestDatabase, type TestDatabase } from "@amazonxbaj/db/testing";
import { ORDER_FIXTURES } from "@amazonxbaj/shared/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let testDb: TestDatabase | null = null;
let mockAuthenticated = true;
let mockSessionAccountId: string | undefined;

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
            ...(mockSessionAccountId ? { sellerAccountId: mockSessionAccountId } : {}),
            exp: Math.floor(Date.now() / 1000) + 3600,
          }
        : null,
  };
});

import { GET } from "../app/api/orders/[orderId]/raw-payload/route";

function get(orderId: string) {
  return GET(new Request(`http://localhost/api/orders/${orderId}/raw-payload`), {
    params: Promise.resolve({ orderId }),
  });
}

describe("GET /api/orders/[orderId]/raw-payload (synthetic test fixtures)", () => {
  beforeEach(async (ctx) => {
    mockAuthenticated = true;
    mockSessionAccountId = undefined;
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

  it("returns the session account's redacted payload and nothing for other accounts", async () => {
    if (!testDb) throw new Error("missing testDb");
    const storeA = await ensureSellerAccount(testDb.db, "Store A");
    const storeB = await ensureSellerAccount(testDb.db, "Store B");
    const fixture = ORDER_FIXTURES[0];
    if (!fixture) throw new Error("expected a fixture order");
    const rawPayload = { source: "orders_v2026_01_01" };
    const savedA = await saveOrder(testDb.db, storeA.id, fixture, { rawPayload });
    const savedB = await saveOrder(testDb.db, storeB.id, fixture, { rawPayload });

    mockAuthenticated = false;
    expect((await get(savedA.orderId)).status).toBe(401);

    mockAuthenticated = true;
    mockSessionAccountId = storeA.id;
    expect((await get("not-a-uuid")).status).toBe(404);
    expect((await get(savedB.orderId)).status).toBe(404);

    const own = await get(savedA.orderId);
    expect(own.status).toBe(200);
    expect(own.headers.get("cache-control")).toBe("no-store");
    const body = (await own.json()) as { payload: Record<string, unknown>; fetchedAt: string };
    expect(body.payload.orderId).toBe(fixture.orderId);
    expect(body.payload).not.toHaveProperty("buyer");
    expect(body.payload).not.toHaveProperty("recipient");
    expect(Number.isNaN(Date.parse(body.fetchedAt))).toBe(false);
  });
});
