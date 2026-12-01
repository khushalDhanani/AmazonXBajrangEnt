// Synthetic data only: invented account names and amounts.
import {
  ensureSellerAccount,
  getLatestFinancialBalances,
  listSyncHealth,
  type Database,
} from "@amazonxbaj/db";
import { createTestDatabase, type TestDatabase } from "@amazonxbaj/db/testing";
import { FINANCE_BALANCES_FIXTURE } from "@amazonxbaj/shared/testing";
import { createSpApiLogger, financeBalanceSchema, SpApiError } from "@amazonxbaj/spapi";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  syncAllAccountsFinanceBalances,
  type FinanceBalancesClient,
} from "../sync/finance-balances-sync.js";

const silentLogger = createSpApiLogger({ level: "silent" });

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

function balancesClient(fail = false): FinanceBalancesClient & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async listBalances({ marketplaceId } = {}) {
      calls.push(marketplaceId ?? "none");
      if (fail) throw new SpApiError({ status: 403, errors: [{ message: "Unauthorized" }] });
      return FINANCE_BALANCES_FIXTURE.balances.map((b) =>
        financeBalanceSchema.parse(structuredClone(b)),
      );
    },
  };
}

const deps = (db: Database, client: FinanceBalancesClient, now: string) => ({
  db,
  createClient: () => client,
  logger: silentLogger,
  now: () => new Date(now),
});

describe("finance balances sync", () => {
  it("stores today's balances under the India date and replaces them on a same-day re-run", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Balance store");

    // 30 Nov 2026, 19:00 UTC is already 1 Dec in India.
    const client = balancesClient();
    const [first] = await syncAllAccountsFinanceBalances(
      deps(db, client, "2026-11-30T19:00:00.000Z"),
    );
    expect(first).toMatchObject({ status: "success", snapshotDate: "2026-12-01", balances: 10 });
    expect(client.calls).toEqual(["A21TJRUUN4KGV"]);

    await syncAllAccountsFinanceBalances(deps(db, balancesClient(), "2026-12-01T06:00:00.000Z"));
    const latest = await getLatestFinancialBalances(db, account.id);
    expect(latest).toHaveLength(10);
    expect(latest.map((b) => b.snapshotDate)).toEqual(Array(10).fill("2026-12-01"));
    const health = await listSyncHealth(db, account.id, new Date("2026-12-01T06:00:00.000Z"));
    expect(health.find((r) => r.stream === "finances_balances")).toMatchObject({ status: "ok" });
  });

  it("records a refused call on its own stream and keeps the stored snapshot", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Refused store");
    await syncAllAccountsFinanceBalances(deps(db, balancesClient(), "2026-12-01T06:00:00.000Z"));

    const [result] = await syncAllAccountsFinanceBalances(
      deps(db, balancesClient(true), "2026-12-02T06:00:00.000Z"),
    );
    expect(result).toMatchObject({ status: "failed", balances: 0 });
    expect(await getLatestFinancialBalances(db, account.id)).toHaveLength(10);
    const health = await listSyncHealth(db, account.id, new Date("2026-12-02T06:00:00.000Z"));
    expect(health.find((r) => r.stream === "finances_balances")).toMatchObject({
      status: "error",
    });
    expect(health.find((r) => r.stream === "finances_summary")).toMatchObject({
      status: "never_run",
    });
  });
});
