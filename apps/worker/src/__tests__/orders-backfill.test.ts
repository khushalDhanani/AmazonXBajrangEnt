import {
  acquireLease,
  ensureSellerAccount,
  markSyncSuccess,
  releaseLease,
  upsertSkuCost,
  type Database,
} from "@amazonxbaj/db";
import { createTestDatabase, type TestDatabase } from "@amazonxbaj/db/testing";
import type { Order } from "@amazonxbaj/shared";
import type { InvalidOrderPayload, SearchOrdersPage } from "@amazonxbaj/spapi";
import { parseIstDay } from "@amazonxbaj/shared";
import { FINANCE_TRANSACTION_FIXTURES, ORDER_FIXTURES } from "@amazonxbaj/shared/testing";
import {
  createSpApiLogger,
  financeTransactionSchema,
  RETURNS_REPORT_TYPES,
  SpApiAuthError,
  SpApiError,
  type GetOrderOptions,
  type ReportRequest,
  type SearchAllOrdersOptions,
  type SearchOrdersParams,
} from "@amazonxbaj/spapi";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  assertBackfillDatabaseAllowed,
  istDayRange,
  planBackfill,
  runBackfill,
  snapshotState,
  type BackfillClient,
  type BackfillOptions,
} from "../sync/orders-backfill.js";

const silentLogger = createSpApiLogger({ level: "silent" });
const NOW = new Date("2026-11-28T00:00:00.000Z");
const SEP_RANGE = {
  start: new Date("2026-09-01T00:00:00Z"),
  end: new Date("2026-10-01T00:00:00Z"),
};
const FINANCE_ORDER = "408-1000010-1010101";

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

interface MockClient extends BackfillClient {
  searchCalls: { params: SearchOrdersParams; options: SearchAllOrdersOptions | undefined }[];
  getOrderCalls: { orderId: string; options: GetOrderOptions | undefined }[];
  financeCalls: string[];
  reportCalls: ReportRequest[];
}

const fixtures = (): Order[] => structuredClone([...ORDER_FIXTURES]);

/** Mocked Amazon responses only; `pages` is served for every searchOrders window. */
function mockClient(
  pages: (SearchOrdersPage | Error)[] = [{ orders: fixtures(), invalidOrders: [] }],
): MockClient {
  const client: MockClient = {
    searchCalls: [],
    getOrderCalls: [],
    financeCalls: [],
    reportCalls: [],
    async *searchAllOrderPages(params, options) {
      client.searchCalls.push({ params, options });
      for (const page of pages) {
        if (page instanceof Error) throw page;
        yield page;
      }
    },
    async getOrder(orderId, options) {
      client.getOrderCalls.push({ orderId, options });
      const order = fixtures().find((o) => o.orderId === orderId);
      if (!order) throw new SpApiError({ status: 404, errors: [{ code: "NotFound" }] });
      return order;
    },
    async listOrderTransactions(amazonOrderId) {
      client.financeCalls.push(amazonOrderId);
      return (FINANCE_TRANSACTION_FIXTURES[amazonOrderId] ?? []).map((tx) =>
        financeTransactionSchema.parse(structuredClone(tx)),
      );
    },
    async fetchReportRows(request) {
      client.reportCalls.push(request);
      return [];
    },
  };
  return client;
}

function deps(db: Database, client: BackfillClient) {
  return { db, client, logger: silentLogger, marketplaceId: "A21TJRUUN4KGV" };
}

const rangeOptions = (windowDays: number | null = null): BackfillOptions => ({
  target: { kind: "range", range: SEP_RANGE, windowDays },
  withFinance: false,
  returnsRange: null,
});

async function count(table: string, accountId: string): Promise<number> {
  if (!testDb) throw new Error("No test database");
  const res = await testDb.pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM ${table} WHERE seller_account_id = $1`,
    [accountId],
  );
  return res.rows[0]?.n ?? -1;
}

describe("backfill date handling", () => {
  it("reads --from/--to as Asia/Kolkata days with --to inclusive", () => {
    expect(istDayRange("2026-09-09", "2026-09-12", NOW)).toEqual({
      start: new Date("2026-09-08T18:30:00.000Z"),
      end: new Date("2026-09-12T18:30:00.000Z"),
    });
  });

  it("clamps createdBefore to 2 minutes before now and rejects bad input", () => {
    expect(istDayRange("2026-11-20", "2026-11-28", NOW).end).toEqual(
      new Date("2026-11-27T23:58:00.000Z"),
    );
    expect(() => parseIstDay("2026-02-31")).toThrow("Invalid date");
    expect(() => parseIstDay("09/09/2026")).toThrow("YYYY-MM-DD");
    expect(() => istDayRange("2026-09-12", "2026-09-09", NOW)).toThrow("--to");
  });
});

describe("backfill plan (dry run makes no calls)", () => {
  it("uses one window by default and splits only when --window-days is given", () => {
    expect(planBackfill(rangeOptions()).orderWindows).toEqual([SEP_RANGE]);
    const split = planBackfill(rangeOptions(7)).orderWindows;
    expect(split).toHaveLength(5);
    expect(split[0]).toEqual({ start: SEP_RANGE.start, end: new Date("2026-09-08T00:00:00Z") });
    expect(split.at(-1)?.end).toEqual(SEP_RANGE.end);
  });

  it("plans returns reports in windows of at most 60 days for both report types", () => {
    const plan = planBackfill({
      ...rangeOptions(),
      returnsRange: { start: new Date("2026-05-01T00:00:00Z"), end: SEP_RANGE.end },
    });
    expect(plan.returnsWindows).toHaveLength(3);
    expect(plan.calls.join("\n")).toContain("6 report(s)");
  });
});

describe("orders backfill (mocked Amazon responses)", () => {
  it("reports an order that failed schema validation instead of dropping it", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const invalid = {
      index: 2,
      orderId: "408-SYNTH-BAD-1",
      lastUpdatedTime: null,
      payload: { orderId: "408-SYNTH-BAD-1" },
      issues: [{ code: "invalid_type", path: ["orderItems"], message: "Expected array" }],
    } as unknown as InvalidOrderPayload;
    const client = mockClient([{ orders: fixtures().slice(0, 2), invalidOrders: [invalid] }]);

    const result = await runBackfill(deps(db, client), account.id, rangeOptions());

    expect(result.complete).toBe(false);
    expect(result.orders).toMatchObject({ found: 3, saved: 2, failed: 1 });
    expect(result.problems).toContain(
      "408-SYNTH-BAD-1: Order failed schema validation: orderItems: Expected array",
    );
  });

  it("range mode follows every page with createdAfter/createdBefore and never BUYER/RECIPIENT", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const all = fixtures();
    const client = mockClient([
      { invalidOrders: [], orders: all.slice(0, 5) },
      { invalidOrders: [], orders: all.slice(5) },
    ]);

    const result = await runBackfill(deps(db, client), account.id, rangeOptions());

    expect(result.complete).toBe(true);
    expect(result.orders).toEqual({ found: 12, saved: 12, updated: 0, unchanged: 0, failed: 0 });
    expect(await count("orders", account.id)).toBe(12);
    expect(client.searchCalls).toHaveLength(1);
    const params = client.searchCalls[0]?.params;
    expect(params).toMatchObject({
      createdAfter: "2026-09-01T00:00:00.000Z",
      createdBefore: "2026-10-01T00:00:00.000Z",
      marketplaceIds: ["A21TJRUUN4KGV"],
      maxResultsPerPage: 100,
      includedData: ["FULFILLMENT", "PACKAGES", "PROCEEDS"],
    });
    expect(params?.lastUpdatedAfter).toBeUndefined();
    expect(client.searchCalls[0]?.options?.maxPages).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("calls searchOrders once per window when --window-days splits the range", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const client = mockClient();

    const result = await runBackfill(deps(db, client), account.id, rangeOptions(10));

    expect(client.searchCalls.map((c) => c.params.createdAfter)).toEqual([
      "2026-09-01T00:00:00.000Z",
      "2026-09-11T00:00:00.000Z",
      "2026-09-21T00:00:00.000Z",
    ]);
    // The same 12 orders served in each window are upserted, never duplicated.
    expect(result.orders).toMatchObject({ found: 36, saved: 12, unchanged: 24, failed: 0 });
    expect(await count("orders", account.id)).toBe(12);
  });

  it("continues remaining windows, finance and returns when one window fails", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const all = fixtures();
    let windowIndex = 0;
    const baseClient = mockClient([]);
    const windowClient: BackfillClient = {
      ...baseClient,
      async *searchAllOrderPages(params, options) {
        baseClient.searchCalls.push({ params, options });
        const idx = windowIndex++;
        if (idx === 0) {
          yield { invalidOrders: [], orders: all.slice(0, 4) };
          throw new SpApiError({ status: 500, errors: [] });
        }
        if (idx === 1) {
          yield { invalidOrders: [], orders: all.slice(4, 6) };
          return;
        }
        yield { invalidOrders: [], orders: all.slice(6, 8) };
      },
    };

    const result = await runBackfill(deps(db, windowClient), account.id, {
      target: { kind: "range", range: SEP_RANGE, windowDays: 10 },
      withFinance: true,
      returnsRange: SEP_RANGE,
    });

    expect(result.complete).toBe(false);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain("stopped at page 2");
    expect(result.orders).toMatchObject({ found: 8, saved: 8, failed: 0 });
    expect(await count("orders", account.id)).toBe(8);
    expect(baseClient.searchCalls).toHaveLength(3);
    expect(baseClient.financeCalls).toHaveLength(8);
    expect(baseClient.reportCalls).toHaveLength(2);
  });

  it("stops immediately on an auth error without calling remaining windows, finance or returns", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const client = mockClient([
      { invalidOrders: [], orders: fixtures().slice(0, 2) },
      new SpApiAuthError({ status: 400, code: "invalid_grant" }),
    ]);

    const result = await runBackfill(deps(db, client), account.id, {
      target: { kind: "range", range: SEP_RANGE, windowDays: 10 },
      withFinance: true,
      returnsRange: SEP_RANGE,
    });

    expect(result.complete).toBe(false);
    expect(result.problems.join(" ")).toContain("stopped:");
    expect(result.orders).toMatchObject({ found: 2, saved: 2 });
    expect(client.searchCalls).toHaveLength(1);
    expect(client.financeCalls).toHaveLength(0);
    expect(client.reportCalls).toHaveLength(0);
  });

  it("re-running creates no duplicates and reports unchanged orders", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const tables = [
      "orders",
      "order_items",
      "order_packages",
      "order_proceeds_lines",
      "raw_payloads",
    ];

    await runBackfill(deps(db, mockClient()), account.id, rangeOptions());
    const first = await Promise.all(tables.map((t) => count(t, account.id)));
    const again = await runBackfill(deps(db, mockClient()), account.id, rangeOptions());

    expect(again.orders).toEqual({ found: 12, saved: 0, updated: 0, unchanged: 12, failed: 0 });
    expect(await Promise.all(tables.map((t) => count(t, account.id)))).toEqual(first);
  });

  it("counts a newer payload as updated and never overwrites with an older one", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    await runBackfill(deps(db, mockClient()), account.id, rangeOptions());
    const withLastUpdated = (lastUpdatedTime: string): Order[] => {
      const orders = fixtures();
      const [first] = orders;
      if (!first) throw new Error("fixture missing");
      first.lastUpdatedTime = lastUpdatedTime;
      return orders;
    };
    const run = (orders: Order[]) =>
      runBackfill(
        deps(db, mockClient([{ orders, invalidOrders: [] }])),
        account.id,
        rangeOptions(),
      );

    // Fixture lastUpdatedTime is 2026-11-20; a newer copy replaces it.
    expect((await run(withLastUpdated("2026-11-26T00:00:00Z"))).orders).toMatchObject({
      updated: 1,
      unchanged: 11,
      saved: 0,
    });
    // An older copy is left unsaved (stored order is newer) and counted as unchanged.
    expect((await run(withLastUpdated("2026-11-01T00:00:00Z"))).orders).toMatchObject({
      updated: 0,
      unchanged: 12,
    });
    const stored = await testDb.pool.query<{ t: Date }>(
      "SELECT last_updated_time AS t FROM orders WHERE amazon_order_id = $1",
      [fixtures()[0]?.orderId],
    );
    expect(stored.rows[0]?.t.toISOString()).toBe("2026-11-26T00:00:00.000Z");
  });

  it("leaves every sync cursor and sku_costs identical", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const cursor = new Date("2026-11-27T10:00:00.000Z");
    for (const stream of ["orders", "finances"] as const) {
      await acquireLease(db, account.id, stream, 60);
      await markSyncSuccess(db, account.id, stream, cursor);
      await releaseLease(db, account.id, stream);
    }
    await upsertSkuCost(db, {
      sellerAccountId: account.id,
      sku: "SKU-TEST",
      cogsMinor: 24576n,
      packagingMinor: 700n,
    });
    const before = await snapshotState(db, account.id);

    await runBackfill(deps(db, mockClient()), account.id, {
      ...rangeOptions(),
      withFinance: true,
      returnsRange: SEP_RANGE,
    });

    const after = await snapshotState(db, account.id);
    expect(after).toEqual(before);
    expect(after.cursors).toEqual({ orders: cursor.toISOString(), finances: cursor.toISOString() });
    expect(after.skuCostRows).toBe(1);
  });

  it("order mode uses getOrder and --with-finance saves that order's transactions", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const client = mockClient();

    const result = await runBackfill(deps(db, client), account.id, {
      target: { kind: "order", orderId: FINANCE_ORDER },
      withFinance: true,
      returnsRange: null,
    });

    expect(result.complete).toBe(true);
    expect(client.searchCalls).toHaveLength(0);
    expect(client.getOrderCalls).toEqual([
      {
        orderId: FINANCE_ORDER,
        options: { includedData: ["FULFILLMENT", "PACKAGES", "PROCEEDS"] },
      },
    ]);
    expect(client.financeCalls).toEqual([FINANCE_ORDER]);
    expect(result.finance).toEqual({
      ordersChecked: 1,
      ordersWithTransactions: 1,
      transactionsSaved: 2,
    });
    expect(await count("fin_transactions", account.id)).toBe(2);
  });

  it("order mode reports a getOrder failure instead of a silent success", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const result = await runBackfill(deps(db, mockClient()), account.id, {
      target: { kind: "order", orderId: "408-0000000-0000000" },
      withFinance: true,
      returnsRange: null,
    });
    expect(result.complete).toBe(false);
    expect(result.problems[0]).toContain("getOrder 408-0000000-0000000 failed");
    expect(result.finance.ordersChecked).toBe(0);
  });

  it("--with-returns requests both returns reports for each 60-day window", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const client = mockClient();
    const returnsRange = { start: new Date("2026-06-01T00:00:00Z"), end: SEP_RANGE.end };

    const result = await runBackfill(deps(db, client), account.id, {
      ...rangeOptions(),
      returnsRange,
    });

    expect(result.returns.reports).toBe(6);
    expect(client.reportCalls.map((r) => [r.reportType, r.dataStartTime])).toEqual([
      [RETURNS_REPORT_TYPES.MFN, "2026-06-01T00:00:00.000Z"],
      [RETURNS_REPORT_TYPES.MFN, "2026-07-31T00:00:00.000Z"],
      [RETURNS_REPORT_TYPES.MFN, "2026-09-29T00:00:00.000Z"],
      [RETURNS_REPORT_TYPES.FBA, "2026-06-01T00:00:00.000Z"],
      [RETURNS_REPORT_TYPES.FBA, "2026-07-31T00:00:00.000Z"],
      [RETURNS_REPORT_TYPES.FBA, "2026-09-29T00:00:00.000Z"],
    ]);
  });

  it("uses the target account's seller_accounts.marketplace_id for orders, finances, and returns", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db, pool } = testDb;
    const ukAccount = await ensureSellerAccount(db, "UK store");
    await pool.query("UPDATE seller_accounts SET marketplace_id = $1 WHERE id = $2", [
      "A1F83G8C2ARO7P",
      ukAccount.id,
    ]);

    const financeMarketplaces: (string | undefined)[] = [];
    const baseClient = mockClient([
      { invalidOrders: [], orders: fixtures().filter((order) => order.orderId === FINANCE_ORDER) },
    ]);
    const recordingClient: BackfillClient = {
      ...baseClient,
      async listOrderTransactions(amazonOrderId, options) {
        financeMarketplaces.push(options?.marketplaceId);
        return baseClient.listOrderTransactions(amazonOrderId, options);
      },
    };

    const result = await runBackfill(
      { db, client: recordingClient, logger: silentLogger },
      ukAccount.id,
      {
        target: { kind: "range", range: SEP_RANGE, windowDays: null },
        withFinance: true,
        returnsRange: SEP_RANGE,
      },
    );

    expect(result.complete).toBe(true);
    expect(baseClient.searchCalls[0]?.params.marketplaceIds).toEqual(["A1F83G8C2ARO7P"]);
    expect(financeMarketplaces).toEqual(["A1F83G8C2ARO7P"]);
    expect(baseClient.reportCalls.map((r) => r.marketplaceIds)).toEqual([
      ["A1F83G8C2ARO7P"],
      ["A1F83G8C2ARO7P"],
    ]);
  });

  it("deduplicates finance lookups across repeated window matches and never double-counts concurrent saves", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    const batch = fixtures().slice(0, 6);

    const [runA, runB] = await Promise.all([
      runBackfill(deps(db, mockClient([{ invalidOrders: [], orders: batch }])), account.id, {
        target: { kind: "range", range: SEP_RANGE, windowDays: 15 },
        withFinance: true,
        returnsRange: null,
      }),
      runBackfill(deps(db, mockClient([{ invalidOrders: [], orders: batch }])), account.id, {
        target: { kind: "range", range: SEP_RANGE, windowDays: 15 },
        withFinance: false,
        returnsRange: null,
      }),
    ]);

    expect(runA.complete).toBe(true);
    expect(runB.complete).toBe(true);
    expect(runA.orders.saved + runB.orders.saved).toBe(batch.length);
    expect(await count("orders", account.id)).toBe(batch.length);
    // Repeated matches across the two windows only trigger one finance lookup per unique order.
    expect(runA.finance.ordersChecked).toBe(batch.length);
  });
});

describe("backfill database host guard", () => {
  it("allows localhost variants by default without leaking credentials", () => {
    for (const host of ["localhost", "LOCALHOST", "127.0.0.1", "[::1]"]) {
      const target = assertBackfillDatabaseAllowed(
        `postgres://seller_user:super-secret@${host}:5433/seller_dashboard?sslmode=disable`,
        false,
      );
      expect(target).toEqual({
        host: host.toLowerCase(),
        database: "seller_dashboard",
        isLocal: true,
      });
    }
  });

  it("rejects non-localhost databases unless allowRemoteDb is true", () => {
    const remoteUrl = "postgres://seller_user:super-secret@prod-db.internal:5432/prod_orders";
    expect(() => assertBackfillDatabaseAllowed(remoteUrl, false)).toThrow(/--allow-remote-db/);
    try {
      assertBackfillDatabaseAllowed(remoteUrl, false);
    } catch (error) {
      expect(error instanceof Error ? error.message : "").not.toContain("super-secret");
    }

    expect(assertBackfillDatabaseAllowed(remoteUrl, true)).toEqual({
      host: "prod-db.internal",
      database: "prod_orders",
      isLocal: false,
    });
  });

  it("rejects invalid database URLs", () => {
    expect(() => assertBackfillDatabaseAllowed("not-a-url", true)).toThrow(/valid URL/);
  });
});
