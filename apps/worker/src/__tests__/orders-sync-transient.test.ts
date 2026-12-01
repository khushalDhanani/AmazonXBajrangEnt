// Synthetic data only: ORDER_FIXTURES and invented failures.
import {
  acquireLease,
  advanceSyncCursor,
  ensureSellerAccount,
  OrderValidationError,
  recordOrderSyncFailure,
  releaseLease,
  type Database,
} from "@amazonxbaj/db";
import { createTestDatabase, type TestDatabase } from "@amazonxbaj/db/testing";
import { ORDER_FIXTURES } from "@amazonxbaj/shared/testing";
import { createSpApiLogger } from "@amazonxbaj/spapi";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isOrderDataError, syncAllAccountsOrders, type OrdersClient } from "../sync/orders-sync.js";

/** When set, every save throws this error (a stand-in for a database blip). */
let failSavesWith: unknown = null;

vi.mock("@amazonxbaj/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@amazonxbaj/db")>();
  const guard =
    <Args extends unknown[], Result>(fn: (...args: Args) => Promise<Result>) =>
    async (...args: Args): Promise<Result> => {
      if (failSavesWith !== null) throw failSavesWith;
      return fn(...args);
    };
  return { ...actual, saveOrder: guard(actual.saveOrder), saveOrders: guard(actual.saveOrders) };
});

/** What pg throws for a deadlock, wrapped the way drizzle wraps query errors. */
function deadlock(): Error {
  return new Error("Failed query: insert into orders", {
    cause: Object.assign(new Error("deadlock detected"), { code: "40P01" }),
  });
}

let testDb: TestDatabase | null = null;
let skipReason = "PostgreSQL unreachable";

beforeEach(async () => {
  failSavesWith = null;
  try {
    testDb = await createTestDatabase();
  } catch (error: unknown) {
    testDb = null;
    skipReason = `PostgreSQL unreachable (${error instanceof Error ? error.message : String(error)})`;
  }
});

afterEach(async () => {
  await testDb?.drop();
});

function deps(db: Database, client: OrdersClient, now: Date) {
  return {
    db,
    createClient: () => client,
    logger: createSpApiLogger({ level: "silent" }),
    marketplaceId: "A21TJRUUN4KGV",
    backfillDays: 30,
    overlapMinutes: 5,
    windowMs: 7 * 24 * 60 * 60 * 1000,
    now: () => now,
  };
}

async function deadLetters(accountId: string) {
  if (!testDb) throw new Error("No test database");
  const res = await testDb.pool.query<{ amazon_order_id: string; failure_count: number }>(
    "SELECT amazon_order_id, failure_count FROM order_sync_failures WHERE seller_account_id = $1",
    [accountId],
  );
  return res.rows;
}

describe("isOrderDataError", () => {
  it("counts only the order's own data errors, never temporary database errors", () => {
    expect(isOrderDataError(new OrderValidationError("408-1", "bad timestamp"))).toBe(true);
    const pg = (code: string) =>
      new Error("Failed query", { cause: Object.assign(new Error("x"), { code }) });
    expect(isOrderDataError(pg("22001"))).toBe(true); // value too long
    expect(isOrderDataError(pg("23505"))).toBe(true); // unique violation
    expect(isOrderDataError(pg("40P01"))).toBe(false); // deadlock
    expect(isOrderDataError(pg("40001"))).toBe(false); // serialization failure
    expect(isOrderDataError(pg("08006"))).toBe(false); // connection failure
    expect(isOrderDataError(new Error("Connection terminated unexpectedly"))).toBe(false);
  });
});

describe("orders sync with temporary database errors", () => {
  it("fails the run without dead-lettering or moving the cursor", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const startCursor = new Date("2026-11-20T00:00:00.000Z");
    await acquireLease(db, account.id, "orders", 60);
    await advanceSyncCursor(db, account.id, "orders", startCursor);
    await releaseLease(db, account.id, "orders");

    const client: OrdersClient = {
      async *searchAllOrderPages() {
        yield { orders: structuredClone(ORDER_FIXTURES.slice(0, 3)), invalidOrders: [] };
      },
    };

    failSavesWith = deadlock();
    for (const at of [
      "2026-11-21T00:00:00.000Z",
      "2026-11-21T00:15:00.000Z",
      "2026-11-21T00:30:00.000Z",
    ]) {
      const [result] = await syncAllAccountsOrders(deps(db, client, new Date(at)));
      expect(result).toMatchObject({ status: "failed", failures: 0, quarantined: 0 });
    }
    // Three blips in a row: nothing blamed on the orders, and the cursor held.
    expect(await deadLetters(account.id)).toEqual([]);
    const state = await testDb.pool.query<{ cursor_time: Date; last_error: string }>(
      "SELECT cursor_time, last_error FROM sync_state WHERE seller_account_id = $1",
      [account.id],
    );
    expect(state.rows[0]?.cursor_time.toISOString()).toBe(startCursor.toISOString());
    expect(state.rows[0]?.last_error).toContain("Failed query");

    // Once the database recovers, the same orders save normally.
    failSavesWith = null;
    const [recovered] = await syncAllAccountsOrders(
      deps(db, client, new Date("2026-11-21T00:45:00.000Z")),
    );
    expect(recovered).toMatchObject({ status: "success", ordersSaved: 3, failures: 0 });
  });

  it("does not count a temporary error against an order already in the dead-letter table", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const order = structuredClone(ORDER_FIXTURES[0]);
    if (!order) throw new Error("Expected ORDER_FIXTURES[0]");
    await recordOrderSyncFailure(db, {
      sellerAccountId: account.id,
      amazonOrderId: order.orderId,
      orderLastUpdatedTime: new Date(order.lastUpdatedTime),
      errorMessage: "earlier failure",
      payload: order,
      quarantineAfter: 3,
    });
    const empty: OrdersClient = {
      async *searchAllOrderPages() {
        yield { orders: [], invalidOrders: [] };
      },
    };

    failSavesWith = deadlock();
    for (const at of [
      "2026-11-21T00:00:00.000Z",
      "2026-11-21T00:15:00.000Z",
      "2026-11-21T00:30:00.000Z",
    ]) {
      const [result] = await syncAllAccountsOrders(deps(db, empty, new Date(at)));
      expect(result?.status).toBe("failed");
    }
    expect(await deadLetters(account.id)).toEqual([
      { amazon_order_id: order.orderId, failure_count: 1 },
    ]);
  });
});
