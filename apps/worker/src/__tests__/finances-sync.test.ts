import { acquireLease, ensureSellerAccount, saveOrder, type Database } from "@amazonxbaj/db";
import { createTestDatabase, type TestDatabase } from "@amazonxbaj/db/testing";
import { FINANCE_TRANSACTION_FIXTURES, ORDER_FIXTURES } from "@amazonxbaj/shared/testing";
import {
  createSpApiLogger,
  financeTransactionSchema,
  SpApiAuthError,
  SpApiError,
  type FinanceTransaction,
} from "@amazonxbaj/spapi";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  syncAllAccountsFinances,
  type FinancesClient,
  type FinancesSyncDeps,
} from "../sync/finances-sync.js";

const silentLogger = createSpApiLogger({ level: "silent" });
const RUN_AT = new Date("2026-11-27T00:00:00.000Z");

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

function fixtureClient(
  override?: (orderId: string) => FinanceTransaction[] | Promise<FinanceTransaction[]>,
): FinancesClient & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async listOrderTransactions(amazonOrderId) {
      calls.push(amazonOrderId);
      if (override) {
        return override(amazonOrderId);
      }
      const raw = FINANCE_TRANSACTION_FIXTURES[amazonOrderId] ?? [];
      return raw.map((tx) => financeTransactionSchema.parse(structuredClone(tx)));
    },
  };
}

function makeDeps(
  db: Database,
  client: FinancesClient,
  now: Date = RUN_AT,
  lookbackDays = 30,
): FinancesSyncDeps {
  return {
    db,
    createClient: () => client,
    logger: silentLogger,
    lookbackDays,
    now: () => now,
  };
}

async function countRows(sql: string, params: unknown[] = []): Promise<number> {
  if (!testDb) throw new Error("no test database");
  const result = await testDb.pool.query<{ n: number }>(sql, params);
  return result.rows[0]?.n ?? -1;
}

async function readState(accountId: string) {
  if (!testDb) throw new Error("no test database");
  const res = await testDb.pool.query<{
    cursor_time: Date | null;
    last_error: string | null;
    lease_until: Date | null;
    last_success_at: Date | null;
  }>(
    `SELECT cursor_time, last_error, lease_until, last_success_at FROM sync_state
     WHERE seller_account_id = $1 AND stream = 'finances'`,
    [accountId],
  );
  return res.rows[0];
}

describe("finances sync", () => {
  it("syncs order transactions idempotently, saves raw payloads, and respects lookback on subsequent runs", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    for (const order of ORDER_FIXTURES) {
      await saveOrder(db, account.id, order);
    }

    const client = fixtureClient();
    const [first] = await syncAllAccountsFinances(makeDeps(db, client));

    // ORDER_FIXTURES has 12 orders: 1 is CANCELLED (408-1000012-1212121), wait: look at recent
    // dates—all 12 fixtures are within 30 days of 2026-11-27, so all 12 are checked; 3 have tx.
    expect(first).toMatchObject({
      status: "success",
      ordersWithTransactions: 3,
      transactionsSaved: 6,
      failures: 0,
    });
    expect(await countRows("SELECT count(*)::int AS n FROM fin_transactions")).toBe(6);
    expect(
      await countRows(
        "SELECT count(*)::int AS n FROM raw_payloads WHERE source = 'finances_v2024_06_19'",
      ),
    ).toBe(6);
    const firstState = await readState(account.id);
    expect(firstState?.cursor_time?.toISOString()).toBe(RUN_AT.toISOString());
    expect(firstState?.last_error).toBeNull();
    expect(firstState?.lease_until).toBeNull();

    // Second run at the same time is idempotent and does not duplicate transactions or raw rows.
    const secondClient = fixtureClient();
    const [second] = await syncAllAccountsFinances(makeDeps(db, secondClient));
    expect(second).toMatchObject({
      status: "success",
      ordersWithTransactions: 3,
      transactionsSaved: 6,
      failures: 0,
    });
    expect(await countRows("SELECT count(*)::int AS n FROM fin_transactions")).toBe(6);
    expect(
      await countRows(
        "SELECT count(*)::int AS n FROM raw_payloads WHERE source = 'finances_v2024_06_19'",
      ),
    ).toBe(6);

    // Later run well past lookback: these orders still hold a DEFERRED transaction (the fixture
    // postage), so they keep being checked until Amazon releases the funds.
    const laterClient = fixtureClient();
    await syncAllAccountsFinances(
      makeDeps(db, laterClient, new Date("2027-02-01T00:00:00.000Z"), 30),
    );
    expect(laterClient.calls).toContain("408-1000002-2222222");
    expect(laterClient.calls).toContain("408-1000003-3333333");
    expect(laterClient.calls).toContain("408-1000010-1010101");

    // Once nothing is DEFERRED, an order past the lookback with transactions is skipped.
    await testDb?.pool.query(
      "UPDATE fin_transactions SET transaction_status = 'RELEASED' WHERE amazon_order_id = $1",
      ["408-1000002-2222222"],
    );
    const releasedClient = fixtureClient();
    await syncAllAccountsFinances(
      makeDeps(db, releasedClient, new Date("2027-02-01T00:00:00.000Z"), 30),
    );
    expect(releasedClient.calls).not.toContain("408-1000002-2222222");
  });

  it("skips an account whose finances lease is already held", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    await acquireLease(db, account.id, "finances", 600);
    const client = fixtureClient();

    const [result] = await syncAllAccountsFinances(makeDeps(db, client));
    expect(result?.status).toBe("skipped_lease_held");
    expect(client.calls).toHaveLength(0);
  });

  it("continues other orders on single-order error, records failure, and releases lease", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    for (const order of ORDER_FIXTURES.slice(0, 3)) {
      await saveOrder(db, account.id, order);
    }

    const client = fixtureClient((orderId) => {
      if (orderId === "408-1000002-2222222") {
        throw new SpApiError({ status: 503, errors: [{ message: "Service unavailable" }] });
      }
      const raw = FINANCE_TRANSACTION_FIXTURES[orderId] ?? [];
      return raw.map((tx) => financeTransactionSchema.parse(structuredClone(tx)));
    });

    const [result] = await syncAllAccountsFinances(makeDeps(db, client));
    expect(result).toMatchObject({
      status: "failed",
      ordersChecked: 3,
      ordersWithTransactions: 1,
      transactionsSaved: 2,
      failures: 1,
    });
    expect(await countRows("SELECT count(*)::int AS n FROM fin_transactions")).toBe(2);
    const state = await readState(account.id);
    expect(state?.cursor_time).toBeNull();
    expect(state?.last_error).toBe("1 of 3 order(s) failed finances sync");
    expect(state?.lease_until).toBeNull();
  });

  it("stops immediately on SpApiAuthError and skips remaining accounts", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const first = await ensureSellerAccount(db, "First store");
    const second = await ensureSellerAccount(db, "Second store");
    const targetOrder = ORDER_FIXTURES[0];
    if (!targetOrder) throw new Error("missing fixture order");
    await saveOrder(db, first.id, targetOrder);
    await saveOrder(db, second.id, targetOrder);

    let authCalls = 0;
    const authClient = fixtureClient(() => {
      authCalls += 1;
      throw new SpApiAuthError({ status: 400, code: "invalid_grant" });
    });
    const createClient = vi.fn(() => authClient);

    const results = await syncAllAccountsFinances({
      ...makeDeps(db, authClient),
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

  it("aborts cleanly when AbortSignal is triggered without advancing cursor", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    for (const order of ORDER_FIXTURES.slice(0, 2)) {
      await saveOrder(db, account.id, order);
    }

    const controller = new AbortController();
    const client = fixtureClient((orderId) => {
      controller.abort();
      const raw = FINANCE_TRANSACTION_FIXTURES[orderId] ?? [];
      return raw.map((tx) => financeTransactionSchema.parse(structuredClone(tx)));
    });

    const [result] = await syncAllAccountsFinances({
      ...makeDeps(db, client),
      signal: controller.signal,
    });

    expect(result?.status).toBe("aborted");
    expect(result?.ordersChecked).toBe(1);
    const state = await readState(account.id);
    expect(state?.cursor_time).toBeNull();
    expect(state?.lease_until).toBeNull();
  });

  it("passes each account's marketplace_id to createClient and listOrderTransactions", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db, pool } = testDb;
    const first = await ensureSellerAccount(db, "India store");
    const second = await ensureSellerAccount(db, "UK store");
    await pool.query("UPDATE seller_accounts SET marketplace_id = $1 WHERE id = $2", [
      "A1F83G8C2ARO7P",
      second.id,
    ]);
    const targetOrder = ORDER_FIXTURES[0];
    if (!targetOrder) throw new Error("Expected ORDER_FIXTURES[0]");
    await saveOrder(db, first.id, targetOrder);
    await saveOrder(db, second.id, targetOrder);

    const calls: { accountId: string; clientMarketplace?: string; queryMarketplace?: string }[] =
      [];
    const results = await syncAllAccountsFinances({
      db,
      createClient: (accountId, clientMarketplace) => ({
        async listOrderTransactions(_orderId, options) {
          calls.push({
            accountId,
            clientMarketplace,
            queryMarketplace: options?.marketplaceId,
          });
          return [];
        },
      }),
      logger: silentLogger,
      lookbackDays: 30,
      now: () => RUN_AT,
    });

    expect(results.map((r) => r.status)).toEqual(["success", "success"]);
    expect(calls).toEqual([
      {
        accountId: first.id,
        clientMarketplace: "A21TJRUUN4KGV",
        queryMarketplace: "A21TJRUUN4KGV",
      },
      {
        accountId: second.id,
        clientMarketplace: "A1F83G8C2ARO7P",
        queryMarketplace: "A1F83G8C2ARO7P",
      },
    ]);
  });
});
