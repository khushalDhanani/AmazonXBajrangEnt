import {
  ensureSellerAccount,
  getOrderCostTreatment,
  orderItemCostTreatments,
  saveOrder,
} from "@amazonxbaj/db";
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

import { POST } from "../app/api/order-cost-treatment/route";

function jsonRequest(body: unknown): Request {
  return new Request("http://localhost/api/order-cost-treatment", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/order-cost-treatment (synthetic test fixtures)", () => {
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

  it("rejects unauthenticated requests with 401 without modifying stored data", async () => {
    if (!testDb) throw new Error("missing testDb");
    const account = await ensureSellerAccount(testDb.db, "My store");
    const fixture = ORDER_FIXTURES[0];
    if (!fixture) throw new Error("expected a fixture order");
    await saveOrder(testDb.db, account.id, fixture);

    mockAuthenticated = false;
    const anonymousRes = await POST(
      jsonRequest({ amazonOrderId: fixture.orderId, treatment: "lost" }),
    );
    expect(anonymousRes.status).toBe(401);

    const scopedRes = await POST(
      jsonRequest({
        sellerAccountId: account.id,
        amazonOrderId: fixture.orderId,
        treatment: "lost",
      }),
    );
    expect(scopedRes.status).toBe(401);
    expect(await getOrderCostTreatment(testDb.db, account.id, fixture.orderId)).toBeNull();
  });

  it("rejects cross-site and non-JSON writes even with a valid session", async () => {
    if (!testDb) throw new Error("missing testDb");
    const account = await ensureSellerAccount(testDb.db, "My store");
    const fixture = ORDER_FIXTURES[0];
    if (!fixture) throw new Error("expected a fixture order");
    await saveOrder(testDb.db, account.id, fixture);
    const body = JSON.stringify({ amazonOrderId: fixture.orderId, treatment: "lost" });
    const post = (headers: Record<string, string>) =>
      POST(
        new Request("http://localhost/api/order-cost-treatment", {
          method: "POST",
          headers,
          body,
        }),
      );

    // A form or text/plain POST from another site needs no CORS preflight.
    expect((await post({ "content-type": "text/plain", origin: "http://localhost" })).status).toBe(
      415,
    );
    expect((await post({ origin: "http://localhost" })).status).toBe(415);
    expect(
      (await post({ "content-type": "application/json", origin: "https://evil.example" })).status,
    ).toBe(403);
    expect((await post({ "content-type": "application/json", origin: "null" })).status).toBe(403);
    expect((await post({ "content-type": "application/json" })).status).toBe(403);
    expect(await getOrderCostTreatment(testDb.db, account.id, fixture.orderId)).toBeNull();

    expect(
      (
        await post({
          "content-type": "application/json; charset=utf-8",
          origin: "http://localhost",
        })
      ).status,
    ).toBe(200);
    expect(await getOrderCostTreatment(testDb.db, account.id, fixture.orderId)).toBe("lost");
  });

  it("derives sellerAccountId from the session and saves, replaces and clears the mark", async () => {
    if (!testDb) throw new Error("missing testDb");
    const account = await ensureSellerAccount(testDb.db, "My store");
    const fixture = ORDER_FIXTURES[0];
    if (!fixture) throw new Error("expected a fixture order");
    await saveOrder(testDb.db, account.id, fixture);

    // Works when sellerAccountId is omitted (derived from session).
    expect(
      (await POST(jsonRequest({ amazonOrderId: fixture.orderId, treatment: "lost" }))).status,
    ).toBe(200);
    expect(await getOrderCostTreatment(testDb.db, account.id, fixture.orderId)).toBe("lost");

    const body = { sellerAccountId: account.id, amazonOrderId: fixture.orderId };
    expect((await POST(jsonRequest({ ...body, treatment: "recovered" }))).status).toBe(200);
    expect(await getOrderCostTreatment(testDb.db, account.id, fixture.orderId)).toBe("recovered");
    expect((await POST(jsonRequest({ ...body, treatment: null }))).status).toBe(200);
    expect(await getOrderCostTreatment(testDb.db, account.id, fixture.orderId)).toBeNull();
  });

  it("saves a per-item mark with a returned count, separate from the order-level mark", async () => {
    if (!testDb) throw new Error("missing testDb");
    const account = await ensureSellerAccount(testDb.db, "My store");
    const fixture = ORDER_FIXTURES[0];
    const itemId = fixture?.orderItems[0]?.orderItemId;
    if (!fixture || !itemId) throw new Error("expected a fixture order item");
    await saveOrder(testDb.db, account.id, fixture);
    const body = { amazonOrderId: fixture.orderId, amazonOrderItemId: itemId };

    expect(
      (await POST(jsonRequest({ ...body, treatment: "lost", returnedQuantity: 1 }))).status,
    ).toBe(200);
    const rows = await testDb.db.select().from(orderItemCostTreatments);
    expect(rows).toMatchObject([
      {
        amazonOrderId: fixture.orderId,
        amazonOrderItemId: itemId,
        treatment: "lost",
        returnedQuantity: 1,
      },
    ]);
    // The order-level mark is untouched.
    expect(await getOrderCostTreatment(testDb.db, account.id, fixture.orderId)).toBeNull();

    for (const bad of [-1, 1.5, "2"]) {
      expect(
        (await POST(jsonRequest({ ...body, treatment: "lost", returnedQuantity: bad }))).status,
      ).toBe(400);
    }
    // A count without an item is rejected; an unknown item is not found.
    expect(
      (
        await POST(
          jsonRequest({ amazonOrderId: fixture.orderId, treatment: "lost", returnedQuantity: 1 }),
        )
      ).status,
    ).toBe(400);
    expect(
      (await POST(jsonRequest({ ...body, amazonOrderItemId: "not-an-item", treatment: "lost" })))
        .status,
    ).toBe(404);

    expect((await POST(jsonRequest({ ...body, treatment: null }))).status).toBe(200);
    expect(await testDb.db.select().from(orderItemCostTreatments)).toEqual([]);
  });

  it("rejects unauthorized cross-account writes with 403 and invalid input or unknown orders", async () => {
    if (!testDb) throw new Error("missing testDb");
    const account = await ensureSellerAccount(testDb.db, "My store");
    const other = await ensureSellerAccount(testDb.db, "Other store");
    const fixture = ORDER_FIXTURES[0];
    if (!fixture) throw new Error("expected a fixture order");
    await saveOrder(testDb.db, account.id, fixture);
    await saveOrder(testDb.db, other.id, fixture);
    const valid = { sellerAccountId: account.id, amazonOrderId: fixture.orderId };

    expect(
      (
        await POST(
          jsonRequest({
            sellerAccountId: other.id,
            amazonOrderId: fixture.orderId,
            treatment: "lost",
          }),
        )
      ).status,
    ).toBe(403);
    expect(await getOrderCostTreatment(testDb.db, other.id, fixture.orderId)).toBeNull();

    // When session is pinned to another account, targeting the first account fails with 403.
    mockSessionAccountId = other.id;
    expect(
      (
        await POST(
          jsonRequest({
            sellerAccountId: account.id,
            amazonOrderId: fixture.orderId,
            treatment: "recovered",
          }),
        )
      ).status,
    ).toBe(403);
    expect(await getOrderCostTreatment(testDb.db, account.id, fixture.orderId)).toBeNull();

    mockSessionAccountId = account.id;
    expect(
      (
        await POST(
          jsonRequest({ ...valid, amazonOrderId: "408-0000000-0000000", treatment: "lost" }),
        )
      ).status,
    ).toBe(404);
    expect((await POST(jsonRequest({ ...valid, treatment: "maybe" }))).status).toBe(400);
    expect(
      (await POST(jsonRequest({ ...valid, sellerAccountId: "x", treatment: "lost" }))).status,
    ).toBe(400);
    expect(
      (await POST(jsonRequest({ ...valid, amazonOrderId: "", treatment: "lost" }))).status,
    ).toBe(400);
    expect((await POST(jsonRequest([]))).status).toBe(400);
  });
});
