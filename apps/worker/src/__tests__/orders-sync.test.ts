import { acquireLease, ensureSellerAccount, type Database } from "@amazonxbaj/db";
import { createTestDatabase, type TestDatabase } from "@amazonxbaj/db/testing";
import type { SearchOrdersResponse } from "@amazonxbaj/shared";
import { ORDER_FIXTURES } from "@amazonxbaj/shared/testing";
import {
  createSpApiLogger,
  SpApiAuthError,
  SpApiError,
  type SearchAllOrdersOptions,
  type SearchOrdersParams,
} from "@amazonxbaj/spapi";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ORDERS_INCLUDED_DATA,
  ORDERS_MAX_PAGES,
  syncAllAccountsOrders,
  type OrdersClient,
  type OrdersSyncDeps,
} from "../sync/orders-sync.js";

const silentLogger = createSpApiLogger({ level: "silent" });
const FIRST_SYNC_AT = new Date("2026-11-20T00:00:00.000Z");
const SECOND_SYNC_AT = new Date("2026-11-27T00:00:00.000Z");

// Expected rows from the synthetic ORDER_FIXTURES: 12 orders with 1 item each, 6 orders with
// 5 order-level and 5 item-level proceeds lines, and 5 SHIPPED orders with one package each.
const EXPECTED_COUNTS = { orders: 12, orderItems: 12, proceedsLines: 60, packages: 5, raw: 12 };

let testDb: TestDatabase | null = null;
let skipReason = "PostgreSQL unreachable";

beforeEach(async () => {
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

interface FixtureClient extends OrdersClient {
  /** Every searchAllOrderPages call the sync made, in order. */
  calls: { params: SearchOrdersParams; options: SearchAllOrdersOptions | undefined }[];
}

/** An OrdersClient that serves the synthetic ORDER_FIXTURES as one page and records its calls. */
function createFixtureClient(): FixtureClient {
  const calls: FixtureClient["calls"] = [];
  return {
    calls,
    async *searchAllOrderPages(params, options) {
      calls.push({ params, options });
      yield { orders: structuredClone([...ORDER_FIXTURES]) };
    },
  };
}

function makeDeps(db: Database, client: OrdersClient, now: Date): OrdersSyncDeps {
  return {
    db,
    createClient: () => client,
    logger: silentLogger,
    marketplaceId: "A21TJRUUN4KGV",
    backfillDays: 30,
    overlapMinutes: 5,
    now: () => now,
  };
}

const COUNTED_TABLES = {
  orders: "orders",
  orderItems: "order_items",
  proceedsLines: "order_proceeds_lines",
  packages: "order_packages",
  raw: "raw_payloads",
} as const;

async function countRows(accountId: string): Promise<Record<keyof typeof COUNTED_TABLES, number>> {
  if (!testDb) throw new Error("No test database");
  const counts = {} as Record<keyof typeof COUNTED_TABLES, number>;
  for (const [key, table] of Object.entries(COUNTED_TABLES) as [
    keyof typeof COUNTED_TABLES,
    string,
  ][]) {
    const res = await testDb.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM ${table} WHERE seller_account_id = $1`,
      [accountId],
    );
    counts[key] = res.rows[0]?.n ?? -1;
  }
  return counts;
}

interface SyncStateRow {
  cursor_time: Date | null;
  last_error: string | null;
  lease_until: Date | null;
}

async function readState(accountId: string): Promise<SyncStateRow | undefined> {
  if (!testDb) throw new Error("No test database");
  const res = await testDb.pool.query<SyncStateRow>(
    `SELECT cursor_time, last_error, lease_until FROM sync_state
     WHERE seller_account_id = $1 AND stream = 'orders'`,
    [accountId],
  );
  return res.rows[0];
}

describe("orders sync", () => {
  it("first sync saves every fetched order and a second sync is idempotent", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const client = createFixtureClient();

    const [first] = await syncAllAccountsOrders(makeDeps(db, client, FIRST_SYNC_AT));
    expect(first).toMatchObject({ status: "success", pages: 1, ordersSeen: 12, ordersSaved: 12 });
    expect(await countRows(account.id)).toEqual(EXPECTED_COUNTS);

    // The fixture source returns the same 12 orders again, so the second sync re-saves them all.
    const [second] = await syncAllAccountsOrders(makeDeps(db, client, SECOND_SYNC_AT));
    expect(second).toMatchObject({ status: "success", ordersSeen: 12, failures: 0 });
    expect(await countRows(account.id)).toEqual(EXPECTED_COUNTS);
  });

  it("uses createdAfter on the first sync and lastUpdatedAfter = cursor on the second", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const client = createFixtureClient();
    await syncAllAccountsOrders(makeDeps(db, client, FIRST_SYNC_AT));
    const firstParams = client.calls[0]?.params;
    expect(firstParams?.createdAfter).toBe("2026-10-21T00:00:00.000Z");
    expect(firstParams?.lastUpdatedAfter).toBeUndefined();

    const cursor = (await readState(account.id))?.cursor_time;
    expect(cursor?.toISOString()).toBe("2026-11-19T23:55:00.000Z");

    await syncAllAccountsOrders(makeDeps(db, client, SECOND_SYNC_AT));
    const secondParams = client.calls[1]?.params;
    expect(secondParams?.lastUpdatedAfter).toBe("2026-11-19T23:55:00.000Z");
    expect(secondParams?.createdAfter).toBeUndefined();
    expect((await readState(account.id))?.cursor_time?.toISOString()).toBe(
      "2026-11-26T23:55:00.000Z",
    );
  });

  it("requests FULFILLMENT, PACKAGES, PROCEEDS with 100 per page and 50 max pages, never BUYER or RECIPIENT", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    await ensureSellerAccount(db, "My store");
    const client = createFixtureClient();
    await syncAllAccountsOrders(makeDeps(db, client, FIRST_SYNC_AT));

    expect(client.calls[0]?.options).toEqual({ maxPages: ORDERS_MAX_PAGES });
    expect(ORDERS_MAX_PAGES).toBe(50);
    const firstParams = client.calls[0]?.params;
    expect(firstParams?.includedData).toEqual(["FULFILLMENT", "PACKAGES", "PROCEEDS"]);
    expect(firstParams?.maxResultsPerPage).toBe(100);
    expect(firstParams?.marketplaceIds).toEqual(["A21TJRUUN4KGV"]);

    expect(client.calls.length).toBeGreaterThan(0);
    for (const { params } of client.calls) {
      expect(params.includedData ?? []).not.toContain("BUYER");
      expect(params.includedData ?? []).not.toContain("RECIPIENT");
    }
    expect(ORDERS_INCLUDED_DATA).not.toContain("BUYER");
    expect(ORDERS_INCLUDED_DATA).not.toContain("RECIPIENT");
  });

  it("skips an account whose lease is already held and leaves that lease in place", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const held = await acquireLease(db, account.id, "orders", 600);
    const client = createFixtureClient();
    const [result] = await syncAllAccountsOrders(makeDeps(db, client, FIRST_SYNC_AT));

    expect(result?.status).toBe("skipped_lease_held");
    expect(client.calls).toHaveLength(0);
    expect((await countRows(account.id)).orders).toBe(0);
    expect((await readState(account.id))?.lease_until?.toISOString()).toBe(
      held?.leaseUntil.toISOString(),
    );
  });

  it("on a forced failure for one order: cursor not moved, last_error set, lease released", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const realClient = createFixtureClient();

    await syncAllAccountsOrders(makeDeps(db, realClient, FIRST_SYNC_AT));
    const cursorBefore = (await readState(account.id))?.cursor_time?.toISOString();

    // Wrap the fixture client so one order has an unparseable lastUpdatedTime; saveOrder rejects it.
    const failingClient: OrdersClient = {
      async *searchAllOrderPages(params, options) {
        for await (const page of realClient.searchAllOrderPages(params, options)) {
          yield {
            ...page,
            orders: page.orders.map((order, index) =>
              index === 0 ? { ...order, lastUpdatedTime: "not-a-timestamp" } : order,
            ),
          };
        }
      },
    };

    const [result] = await syncAllAccountsOrders(makeDeps(db, failingClient, SECOND_SYNC_AT));
    expect(result).toMatchObject({
      status: "failed",
      ordersSeen: 12,
      ordersSaved: 11,
      failures: 1,
    });

    const state = await readState(account.id);
    expect(state?.cursor_time?.toISOString()).toBe(cursorBefore);
    expect(state?.last_error).toBe("1 of 12 order(s) failed to save");
    expect(state?.lease_until).toBeNull();
  });

  it("on an SP-API failure: cursor not moved, last_error set, lease released, next account still synced", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const broken = await ensureSellerAccount(db, "Broken store");
    const healthy = await ensureSellerAccount(db, "Healthy store");
    const fixtureClient = createFixtureClient();
    const brokenClient: OrdersClient = {
      // eslint-disable-next-line require-yield
      async *searchAllOrderPages() {
        throw new SpApiError({ status: 503, errors: [{ message: "Service unavailable" }] });
      },
    };

    const results = await syncAllAccountsOrders({
      ...makeDeps(db, fixtureClient, FIRST_SYNC_AT),
      createClient: (id) => (id === broken.id ? brokenClient : fixtureClient),
    });

    expect(results.map((r) => r.status)).toEqual(["failed", "success"]);
    const brokenState = await readState(broken.id);
    expect(brokenState?.cursor_time).toBeNull();
    expect(brokenState?.last_error).toContain("status 503");
    expect(brokenState?.lease_until).toBeNull();
    expect((await countRows(healthy.id)).orders).toBe(12);
  });

  it("never retries after SpApiAuthError: remaining accounts are skipped without SP-API calls", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const first = await ensureSellerAccount(db, "First store");
    const second = await ensureSellerAccount(db, "Second store");
    let authCalls = 0;
    const authFailingClient: OrdersClient = {
      // eslint-disable-next-line require-yield
      async *searchAllOrderPages() {
        authCalls += 1;
        throw new SpApiAuthError({ status: 400, code: "invalid_grant" });
      },
    };
    const createClient = vi.fn(() => authFailingClient);

    const results = await syncAllAccountsOrders({
      ...makeDeps(db, authFailingClient, FIRST_SYNC_AT),
      createClient,
    });

    expect(results.map((r) => r.status)).toEqual(["auth_failed", "skipped_auth_error"]);
    expect(authCalls).toBe(1);
    expect(createClient).toHaveBeenCalledTimes(1);
    const firstState = await readState(first.id);
    expect(firstState?.last_error).toContain("invalid_grant");
    expect(firstState?.lease_until).toBeNull();
    expect(await readState(second.id)).toBeUndefined();
  });

  it("does not move the cursor when maxPages is reached with more pages remaining", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    let pagesServed = 0;
    const endlessClient: OrdersClient = {
      async *searchAllOrderPages(_params, options) {
        const maxPages = options?.maxPages ?? 1;
        for (let i = 0; i < maxPages; i += 1) {
          pagesServed += 1;
          const page: SearchOrdersResponse = { orders: [], pagination: { nextToken: `t${i}` } };
          yield page;
        }
      },
    };

    const [result] = await syncAllAccountsOrders(makeDeps(db, endlessClient, FIRST_SYNC_AT));

    expect(pagesServed).toBe(50);
    expect(result).toMatchObject({ status: "failed", pages: 50 });
    const state = await readState(account.id);
    expect(state?.cursor_time).toBeNull();
    expect(state?.last_error).toBe("Stopped after 50 pages with more pages remaining");
    expect(state?.lease_until).toBeNull();
  });
});
