import {
  acquireLease,
  advanceSyncCursor,
  ensureSellerAccount,
  recordOrderSyncFailure,
  releaseLease,
  type Database,
} from "@amazonxbaj/db";
import { createTestDatabase, type TestDatabase } from "@amazonxbaj/db/testing";
import type { Order } from "@amazonxbaj/shared";
import type { InvalidOrderPayload, SearchOrdersPage } from "@amazonxbaj/spapi";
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
      yield { invalidOrders: [], orders: structuredClone([...ORDER_FIXTURES]) };
    },
  };
}

function makeDeps(
  db: Database,
  client: OrdersClient,
  now: Date,
  overrides: Partial<OrdersSyncDeps> = {},
): OrdersSyncDeps {
  return {
    db,
    createClient: () => client,
    logger: silentLogger,
    marketplaceId: "A21TJRUUN4KGV",
    backfillDays: 30,
    overlapMinutes: 5,
    now: () => now,
    ...overrides,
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

interface DeadLetterRow {
  amazon_order_id: string;
  failure_count: number;
  error_message: string;
  payload: unknown;
  quarantined_at: Date | null;
  resolved_at: Date | null;
}

async function readDeadLetters(accountId: string): Promise<DeadLetterRow[]> {
  if (!testDb) throw new Error("No test database");
  const res = await testDb.pool.query<DeadLetterRow>(
    `SELECT amazon_order_id, failure_count, error_message, payload, quarantined_at, resolved_at
     FROM order_sync_failures WHERE seller_account_id = $1 ORDER BY first_failed_at ASC`,
    [accountId],
  );
  return res.rows;
}

describe("orders sync", () => {
  it("first sync saves every fetched order and a second sync is idempotent", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const client = createFixtureClient();

    const [first] = await syncAllAccountsOrders(makeDeps(db, client, FIRST_SYNC_AT));
    expect(first).toMatchObject({ status: "success", failures: 0, quarantined: 0 });
    expect(first?.pages).toBeGreaterThan(1);
    expect(await countRows(account.id)).toEqual(EXPECTED_COUNTS);

    // The fixture source returns the same 12 orders again, so the second sync re-saves them all.
    const [second] = await syncAllAccountsOrders(makeDeps(db, client, SECOND_SYNC_AT));
    expect(second).toMatchObject({ status: "success", failures: 0, quarantined: 0 });
    expect(await countRows(account.id)).toEqual(EXPECTED_COUNTS);
  }, 15_000);

  it("uses createdAfter on the first sync and lastUpdatedAfter = cursor on the second", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const client = createFixtureClient();
    await syncAllAccountsOrders(makeDeps(db, client, FIRST_SYNC_AT));
    const firstSyncCount = client.calls.length;
    expect(firstSyncCount).toBeGreaterThan(1);
    expect(client.calls[0]?.params.createdAfter).toBe("2026-10-21T00:00:00.000Z");
    for (const call of client.calls) {
      expect(call.params.createdAfter).toBeDefined();
      expect(call.params.lastUpdatedAfter).toBeUndefined();
    }

    const cursor = (await readState(account.id))?.cursor_time;
    expect(cursor?.toISOString()).toBe("2026-11-19T23:55:00.000Z");

    await syncAllAccountsOrders(makeDeps(db, client, SECOND_SYNC_AT));
    const secondCalls = client.calls.slice(firstSyncCount);
    expect(secondCalls[0]?.params.lastUpdatedAfter).toBe("2026-11-19T23:55:00.000Z");
    for (const call of secondCalls) {
      expect(call.params.lastUpdatedAfter).toBeDefined();
      expect(call.params.createdAfter).toBeUndefined();
    }
    expect((await readState(account.id))?.cursor_time?.toISOString()).toBe(
      "2026-11-26T23:55:00.000Z",
    );
  }, 15_000);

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
  }, 15_000);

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

  it("dead-letters a failing order, advances the cursor past it, quarantines after retries, and skips on overlap", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const realClient = createFixtureClient();

    await syncAllAccountsOrders(makeDeps(db, realClient, FIRST_SYNC_AT));

    const poisonOrderId = ORDER_FIXTURES[0]?.orderId ?? "";
    const failingClient: OrdersClient = {
      async *searchAllOrderPages() {
        yield {
          invalidOrders: [],
          orders: ORDER_FIXTURES.map((order, index) =>
            index === 0
              ? ({
                  ...structuredClone(order),
                  lastUpdatedTime: "not-a-timestamp",
                  buyer: { name: "Synthetic PII" },
                } as unknown as Order)
              : structuredClone(order),
          ),
        };
      },
    };

    // Short 15-min run (1 window) with maxOrderFailures: 2.
    const run2At = new Date("2026-11-20T00:15:00.000Z");
    const [res2] = await syncAllAccountsOrders(
      makeDeps(db, failingClient, run2At, { maxOrderFailures: 2 }),
    );
    expect(res2).toMatchObject({
      status: "failed",
      ordersSeen: 12,
      ordersSaved: 11,
      failures: 1,
      quarantined: 0,
    });

    // Cursor STILL advanced despite the poison order!
    const state2 = await readState(account.id);
    expect(state2?.cursor_time?.toISOString()).toBe("2026-11-20T00:10:00.000Z");
    expect(state2?.last_error).toBe("1 of 12 order(s) failed to save");
    expect(state2?.lease_until).toBeNull();

    // Dead-letter row recorded without PII.
    let deadLetters = await readDeadLetters(account.id);
    expect(deadLetters).toHaveLength(1);
    expect(deadLetters[0]?.amazon_order_id).toBe(poisonOrderId);
    expect(deadLetters[0]?.failure_count).toBe(1);
    expect(deadLetters[0]?.quarantined_at).toBeNull();
    expect(deadLetters[0]?.payload).not.toHaveProperty("buyer");

    // Next run retries the dead-letter entry -> hits failure_count 2 -> quarantined.
    // Meanwhile, overlap returns the poison order (now quarantined), so the sync skips it cleanly!
    const run3At = new Date("2026-11-20T00:30:00.000Z");
    const [res3] = await syncAllAccountsOrders(
      makeDeps(db, failingClient, run3At, { maxOrderFailures: 2 }),
    );
    expect(res3).toMatchObject({
      status: "success",
      ordersSeen: 12,
      ordersSaved: 11,
      failures: 0,
      quarantined: 1,
    });

    deadLetters = await readDeadLetters(account.id);
    expect(deadLetters[0]?.failure_count).toBe(2);
    expect(deadLetters[0]?.quarantined_at).toBeInstanceOf(Date);
    expect(deadLetters[0]?.resolved_at).toBeNull();

    const state3 = await readState(account.id);
    expect(state3?.cursor_time?.toISOString()).toBe("2026-11-20T00:25:00.000Z");
    expect(state3?.last_error).toBeNull();
  });

  it("retries transient dead-letter failures and marks them resolved when they succeed", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    await acquireLease(db, account.id, "orders", 60);
    await advanceSyncCursor(db, account.id, "orders", new Date("2026-11-20T00:00:00.000Z"));
    await releaseLease(db, account.id, "orders");

    const validOrder = structuredClone(ORDER_FIXTURES[0]);
    if (!validOrder) throw new Error("fixture missing");
    await recordOrderSyncFailure(db, {
      sellerAccountId: account.id,
      amazonOrderId: validOrder.orderId,
      orderLastUpdatedTime: new Date(validOrder.lastUpdatedTime),
      errorMessage: "Transient DB timeout",
      payload: validOrder,
      quarantineAfter: 3,
    });

    const emptyClient: OrdersClient = {
      async *searchAllOrderPages() {
        yield { invalidOrders: [], orders: [] };
      },
    };
    const [result] = await syncAllAccountsOrders(
      makeDeps(db, emptyClient, new Date("2026-11-20T00:15:00.000Z")),
    );
    expect(result).toMatchObject({ status: "success", ordersSaved: 1, failures: 0 });
    expect((await countRows(account.id)).orders).toBe(1);
    const deadLetters = await readDeadLetters(account.id);
    expect(deadLetters[0]?.resolved_at).toBeInstanceOf(Date);
  });

  it("keeps the cursor until a window is fully fetched, so a mid-window crash skips nothing", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const startCursor = new Date("2026-11-20T00:00:00.000Z");
    await acquireLease(db, account.id, "orders", 60);
    await advanceSyncCursor(db, account.id, "orders", startCursor);
    await releaseLease(db, account.id, "orders");

    // Amazon does not document the order: page 1 comes back newest-first, and the older orders
    // on page 2 are never delivered because the run crashes.
    const page1Orders = structuredClone(ORDER_FIXTURES.slice(0, 3)).sort((a, b) =>
      b.lastUpdatedTime.localeCompare(a.lastUpdatedTime),
    );
    const failOnPage2Client: OrdersClient = {
      async *searchAllOrderPages() {
        yield { invalidOrders: [], orders: page1Orders, pagination: { nextToken: "p2" } };
        throw new SpApiError({ status: 503, errors: [{ message: "Service unavailable" }] });
      },
    };

    const [result] = await syncAllAccountsOrders(
      makeDeps(db, failOnPage2Client, new Date("2026-11-25T00:00:00.000Z"), {
        windowMs: 7 * 24 * 60 * 60 * 1000,
      }),
    );

    expect(result).toMatchObject({ status: "failed", pages: 1, ordersSaved: 3 });
    const state = await readState(account.id);
    expect(state?.cursor_time?.toISOString()).toBe(startCursor.toISOString());
    expect(state?.last_error).toContain("status 503");
    expect(state?.lease_until).toBeNull();

    // The next run asks for the same window again, from before the old cursor.
    const calls: SearchOrdersParams[] = [];
    const retryClient: OrdersClient = {
      async *searchAllOrderPages(params) {
        calls.push(params);
        yield { invalidOrders: [], orders: [] };
      },
    };
    await syncAllAccountsOrders(
      makeDeps(db, retryClient, new Date("2026-11-25T00:15:00.000Z"), {
        windowMs: 7 * 24 * 60 * 60 * 1000,
      }),
    );
    const firstAfter = calls[0]?.lastUpdatedAfter;
    expect(firstAfter && new Date(firstAfter).getTime()).toBeLessThanOrEqual(startCursor.getTime());
  });

  it("splits large catch-ups into bounded time windows ending with an open-ended tail", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    await acquireLease(db, account.id, "orders", 60);
    await advanceSyncCursor(db, account.id, "orders", new Date("2026-11-20T00:00:00.000Z"));
    await releaseLease(db, account.id, "orders");

    const calls: SearchOrdersParams[] = [];
    const windowClient: OrdersClient = {
      async *searchAllOrderPages(params) {
        calls.push(params);
        yield { invalidOrders: [], orders: [] };
      },
    };

    const syncAt = new Date("2026-11-22T12:00:00.000Z");
    const [result] = await syncAllAccountsOrders(makeDeps(db, windowClient, syncAt));
    expect(result?.status).toBe("success");
    expect(calls.map((c) => [c.lastUpdatedAfter, c.lastUpdatedBefore])).toEqual([
      ["2026-11-20T00:00:00.000Z", "2026-11-21T00:00:00.000Z"],
      ["2026-11-21T00:00:00.000Z", "2026-11-22T00:00:00.000Z"],
      ["2026-11-22T00:00:00.000Z", "2026-11-22T11:55:00.000Z"],
      ["2026-11-22T11:55:00.000Z", undefined],
    ]);
    expect((await readState(account.id))?.cursor_time?.toISOString()).toBe(
      "2026-11-22T11:55:00.000Z",
    );
  });

  it("splits an overflowing window that hits ORDERS_MAX_PAGES so a large backlog completes", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    await acquireLease(db, account.id, "orders", 60);
    await advanceSyncCursor(db, account.id, "orders", new Date("2026-11-20T00:00:00.000Z"));
    await releaseLease(db, account.id, "orders");

    const sample = structuredClone(ORDER_FIXTURES[0]);
    if (!sample) throw new Error("fixture missing");
    const calls: { after?: string; before?: string }[] = [];

    const syncAt = new Date("2026-11-21T00:00:00.000Z");
    const denseClient: OrdersClient = {
      async *searchAllOrderPages(params, options) {
        calls.push({ after: params.lastUpdatedAfter, before: params.lastUpdatedBefore });
        const afterMs = Date.parse(params.lastUpdatedAfter ?? "");
        const beforeMs = params.lastUpdatedBefore
          ? Date.parse(params.lastUpdatedBefore)
          : syncAt.getTime();
        // Any window wider than 12 hours simulates > 50 pages (exceeds ORDERS_MAX_PAGES).
        if (beforeMs - afterMs > 12 * 60 * 60 * 1000) {
          const maxPages = options?.maxPages ?? 1;
          for (let i = 0; i < maxPages; i += 1) {
            yield {
              invalidOrders: [],
              orders: [
                { ...sample, lastUpdatedTime: params.lastUpdatedAfter ?? sample.lastUpdatedTime },
              ],
              pagination: { nextToken: `t${i}` },
            };
          }
          return;
        }
        yield {
          invalidOrders: [],
          orders: [
            { ...sample, lastUpdatedTime: params.lastUpdatedAfter ?? sample.lastUpdatedTime },
          ],
        };
      },
    };

    const [result] = await syncAllAccountsOrders(
      makeDeps(db, denseClient, syncAt, { windowMs: 24 * 60 * 60 * 1000 }),
    );

    expect(result?.status).toBe("success");
    // Initial open-ended 24h window hit 50 pages -> split into [00:00, 11:57:30), [11:57:30, 23:55), [23:55, now).
    expect(calls.length).toBeGreaterThanOrEqual(4);
    const state = await readState(account.id);
    expect(state?.cursor_time?.toISOString()).toBe("2026-11-20T23:55:00.000Z");
    expect(state?.last_error).toBeNull();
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

  it("stops cleanly when maxPages is reached with empty pages instead of splitting forever", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    let pagesServed = 0;
    const endlessClient: OrdersClient = {
      async *searchAllOrderPages(_params, options) {
        const maxPages = options?.maxPages ?? 1;
        for (let i = 0; i < maxPages; i += 1) {
          pagesServed += 1;
          const page: SearchOrdersPage = {
            orders: [],
            invalidOrders: [],
            pagination: { nextToken: `t${i}` },
          };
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

  it("uses each seller account's marketplace_id instead of a global marketplaceId", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db, pool } = testDb;
    const inAccount = await ensureSellerAccount(db, "India store");
    const ukAccount = await ensureSellerAccount(db, "UK store");
    await pool.query("UPDATE seller_accounts SET marketplace_id = $1 WHERE id = $2", [
      "A1F83G8C2ARO7P",
      ukAccount.id,
    ]);

    const seenCalls: {
      accountId: string;
      clientMarketplace?: string;
      searchMarketplaces?: string[];
    }[] = [];

    const results = await syncAllAccountsOrders({
      db,
      createClient: (accountId, clientMarketplace) => ({
        async *searchAllOrderPages(params) {
          seenCalls.push({
            accountId,
            clientMarketplace,
            searchMarketplaces: params.marketplaceIds,
          });
          yield { invalidOrders: [], orders: [] };
        },
      }),
      logger: silentLogger,
      // Even if a global fallback is provided, each account uses its DB marketplace_id.
      marketplaceId: "A21TJRUUN4KGV",
      backfillDays: 1,
      overlapMinutes: 5,
      now: () => FIRST_SYNC_AT,
    });

    expect(results.map((r) => r.status)).toEqual(["success", "success"]);
    expect(seenCalls).toEqual([
      {
        accountId: inAccount.id,
        clientMarketplace: "A21TJRUUN4KGV",
        searchMarketplaces: ["A21TJRUUN4KGV"],
      },
      {
        accountId: ukAccount.id,
        clientMarketplace: "A1F83G8C2ARO7P",
        searchMarketplaces: ["A1F83G8C2ARO7P"],
      },
    ]);
  });

  it("persists searchOrders page requestId into raw_payloads", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db, pool } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const sampleOrder = ORDER_FIXTURES[0];
    if (!sampleOrder) throw new Error("Expected ORDER_FIXTURES[0]");

    const [result] = await syncAllAccountsOrders({
      ...makeDeps(
        db,
        {
          async *searchAllOrderPages() {
            yield {
              invalidOrders: [],
              orders: [structuredClone(sampleOrder)],
              requestId: "amzn-req-page-42",
            };
          },
        },
        FIRST_SYNC_AT,
        { backfillDays: 1 },
      ),
    });

    expect(result?.status).toBe("success");
    const stored = await pool.query<{ request_id: string | null }>(
      "SELECT request_id FROM raw_payloads WHERE seller_account_id = $1 AND external_id = $2",
      [account.id, sampleOrder.orderId],
    );
    expect(stored.rows[0]?.request_id).toBe("amzn-req-page-42");
  });

  it("dead-letters an order that fails schema validation without failing its page", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db, pool } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const valid = structuredClone(ORDER_FIXTURES.slice(0, 2));
    const template = ORDER_FIXTURES[2];
    if (!template) throw new Error("Expected ORDER_FIXTURES[2]");
    // What the strict client returns for a malformed order: the raw payload and its issues.
    const invalid = {
      index: 2,
      orderId: template.orderId,
      lastUpdatedTime: "2026-11-20T09:30:00.000Z",
      payload: {
        ...structuredClone(template),
        orderItems: "not-an-array",
        buyer: { buyerName: "Synthetic" },
      },
      issues: [{ code: "invalid_type", path: ["orderItems"], message: "Expected array" }],
    } as unknown as InvalidOrderPayload;
    // Amazon returns the page once; later windows and runs are empty.
    let served = false;
    const client: OrdersClient = {
      async *searchAllOrderPages() {
        if (served) {
          yield { orders: [], invalidOrders: [] };
          return;
        }
        served = true;
        yield { orders: structuredClone(valid), invalidOrders: [invalid] };
      },
    };

    const run = async (iso: string) =>
      (await syncAllAccountsOrders(makeDeps(db, client, new Date(iso))))[0];

    const r1 = await run("2026-11-20T10:00:00.000Z");
    // The valid orders are saved; only the malformed one fails, into the dead-letter table.
    expect(r1).toMatchObject({ ordersSeen: 3, ordersSaved: 2, failures: 1, quarantined: 0 });
    let dl = await readDeadLetters(account.id);
    expect(dl).toHaveLength(1);
    expect(dl[0]?.amazon_order_id).toBe(template.orderId);
    expect(dl[0]?.error_message).toBe("Order failed schema validation: orderItems: Expected array");
    expect(dl[0]?.payload).not.toHaveProperty("buyer");
    const cursor = await pool.query<{ cursor_time: Date }>(
      "SELECT cursor_time FROM sync_state WHERE seller_account_id = $1",
      [account.id],
    );
    expect(cursor.rows[0]?.cursor_time).toBeInstanceOf(Date);

    // Retries re-validate the stored payload, so it is never saved; it is quarantined at 3.
    await run("2026-11-20T10:15:00.000Z");
    const r3 = await run("2026-11-20T10:30:00.000Z");
    dl = await readDeadLetters(account.id);
    expect(dl[0]?.quarantined_at).toBeInstanceOf(Date);
    expect(r3?.quarantined).toBeGreaterThanOrEqual(1);
    const stored = await pool.query<{ c: number }>(
      "SELECT count(*)::int AS c FROM orders WHERE seller_account_id = $1 AND amazon_order_id = $2",
      [account.id, template.orderId],
    );
    expect(stored.rows[0]?.c).toBe(0);
  });

  it("fails the window for an invalid order without an ID, after saving its valid neighbours", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db, pool } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const invalid = {
      index: 1,
      orderId: null,
      lastUpdatedTime: null,
      payload: { orderId: "" },
      issues: [{ code: "too_small", path: ["orderId"], message: "Too small" }],
    } as unknown as InvalidOrderPayload;
    const client: OrdersClient = {
      async *searchAllOrderPages() {
        yield { orders: structuredClone(ORDER_FIXTURES.slice(0, 1)), invalidOrders: [invalid] };
      },
    };
    const [r] = await syncAllAccountsOrders(
      makeDeps(db, client, new Date("2026-11-20T10:00:00.000Z")),
    );
    expect(r).toMatchObject({ status: "failed", ordersSaved: 1 });
    expect(await readDeadLetters(account.id)).toEqual([]);
    const saved = await pool.query<{ c: number }>(
      "SELECT count(*)::int AS c FROM orders WHERE seller_account_id = $1",
      [account.id],
    );
    expect(saved.rows[0]?.c).toBe(1);
  });

  it("tracks a poison order across multiple runs until quarantine, skips repeats, and recovers on newer update", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db, pool } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const template = ORDER_FIXTURES[0];
    if (!template) throw new Error("Expected ORDER_FIXTURES[0]");
    const poisonOrderId = template.orderId;
    const staleTimestamp = "2026-11-20T09:00:00.000Z";

    // Run 1: poison order arrives alongside healthy orders -> failureCount=1, cursor moves.
    const run1Poison = {
      ...structuredClone(template),
      lastUpdatedTime: staleTimestamp,
      salesChannel: undefined,
    } as unknown as Order;
    let serveRun1 = true;
    let redeliverQuarantined = false;
    let sendFixedUpdate = false;
    const lifecycleClient: OrdersClient = {
      async *searchAllOrderPages() {
        if (serveRun1) {
          serveRun1 = false;
          yield {
            invalidOrders: [],
            orders: [run1Poison, ...structuredClone(ORDER_FIXTURES.slice(1, 4))],
          };
          return;
        }
        if (redeliverQuarantined) {
          yield {
            invalidOrders: [],
            orders: [
              {
                ...structuredClone(template),
                lastUpdatedTime: "not-a-timestamp",
                salesChannel: undefined,
              } as unknown as Order,
            ],
          };
          return;
        }
        if (sendFixedUpdate) {
          // Amazon delivers the fix once, though a long catch-up is split into several windows.
          sendFixedUpdate = false;
          yield {
            invalidOrders: [],
            orders: [
              {
                ...structuredClone(template),
                lastUpdatedTime: "2026-11-21T10:00:00.000Z",
              },
            ],
          };
          return;
        }
        yield { invalidOrders: [], orders: [] };
      },
    };

    const r1 = await syncAllAccountsOrders(
      makeDeps(db, lifecycleClient, new Date("2026-11-20T10:00:00.000Z")),
    );
    expect(r1[0]).toMatchObject({ status: "failed", ordersSaved: 3, failures: 1, quarantined: 0 });
    expect((await readDeadLetters(account.id))[0]?.failure_count).toBe(1);

    // Run 2: retried on startup, fails again -> failureCount=2, still below default quarantine limit 3.
    const r2 = await syncAllAccountsOrders(
      makeDeps(db, lifecycleClient, new Date("2026-11-20T10:15:00.000Z")),
    );
    expect(r2[0]).toMatchObject({ status: "success", ordersSaved: 0, failures: 0, quarantined: 0 });
    let dl = await readDeadLetters(account.id);
    expect(dl[0]?.failure_count).toBe(2);
    expect(dl[0]?.quarantined_at).toBeNull();

    // Run 3: retried again -> hits default limit 3 and is quarantined.
    const r3 = await syncAllAccountsOrders(
      makeDeps(db, lifecycleClient, new Date("2026-11-20T10:30:00.000Z")),
    );
    expect(r3[0]).toMatchObject({ status: "success", quarantined: 1 });
    dl = await readDeadLetters(account.id);
    expect(dl[0]?.failure_count).toBe(3);
    expect(dl[0]?.quarantined_at).toBeInstanceOf(Date);
    expect(dl[0]?.resolved_at).toBeNull();

    // Run 4: quarantined poison order is redelivered by Amazon -> skipped cleanly without incrementing failure_count.
    redeliverQuarantined = true;
    const r4 = await syncAllAccountsOrders(
      makeDeps(db, lifecycleClient, new Date("2026-11-20T10:45:00.000Z")),
    );
    expect(r4[0]).toMatchObject({ status: "success", ordersSeen: 1, ordersSaved: 0, failures: 0 });
    dl = await readDeadLetters(account.id);
    expect(dl[0]?.failure_count).toBe(3);
    expect(dl[0]?.resolved_at).toBeNull();

    // Run 5: fixed payload arrives with a newer valid lastUpdatedTime -> saved & dead-letter resolved.
    redeliverQuarantined = false;
    sendFixedUpdate = true;
    const r5 = await syncAllAccountsOrders(
      makeDeps(db, lifecycleClient, new Date("2026-11-21T11:00:00.000Z")),
    );
    expect(r5[0]).toMatchObject({ status: "success", ordersSeen: 1, ordersSaved: 1, failures: 0 });
    dl = await readDeadLetters(account.id);
    expect(dl[0]?.amazon_order_id).toBe(poisonOrderId);
    expect(dl[0]?.resolved_at).toBeInstanceOf(Date);
    const saved = await pool.query<{ c: number }>(
      "SELECT count(*)::int AS c FROM orders WHERE seller_account_id = $1 AND amazon_order_id = $2",
      [account.id, poisonOrderId],
    );
    expect(saved.rows[0]?.c).toBe(1);
  });

  it("isolates orders, raw payloads, and sync cursors across seller accounts even on shared orderIds", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const storeA = await ensureSellerAccount(db, "Sync Store A");
    const storeB = await ensureSellerAccount(db, "Sync Store B");
    const baseOrder = ORDER_FIXTURES[0];
    if (!baseOrder) throw new Error("Expected ORDER_FIXTURES[0]");

    const orderForA: Order = {
      ...structuredClone(baseOrder),
      orderId: "408-SHARED-SYNC-0001",
      fulfillment: { fulfillmentStatus: "UNSHIPPED", fulfilledBy: "MERCHANT" },
    };
    const orderForB: Order = {
      ...structuredClone(baseOrder),
      orderId: "408-SHARED-SYNC-0001",
      fulfillment: { fulfillmentStatus: "SHIPPED", fulfilledBy: "AMAZON" },
    };

    const results = await syncAllAccountsOrders({
      db,
      createClient: (accountId) => ({
        async *searchAllOrderPages() {
          yield { invalidOrders: [], orders: accountId === storeA.id ? [orderForA] : [orderForB] };
        },
      }),
      logger: silentLogger,
      backfillDays: 1,
      overlapMinutes: 5,
      now: () => FIRST_SYNC_AT,
    });

    expect(results.map((r) => [r.accountId, r.ordersSaved])).toEqual([
      [storeA.id, 1],
      [storeB.id, 1],
    ]);
    expect((await countRows(storeA.id)).orders).toBe(1);
    expect((await countRows(storeB.id)).orders).toBe(1);
    expect((await readState(storeA.id))?.cursor_time?.toISOString()).toBe(
      "2026-11-19T23:55:00.000Z",
    );
    expect((await readState(storeB.id))?.cursor_time?.toISOString()).toBe(
      "2026-11-19T23:55:00.000Z",
    );
  });
});
