// Synthetic data only: invented account names, order IDs and amounts.
import {
  ensureSellerAccount,
  getFinancialSummaryMonth,
  listSyncHealth,
  saveOrder,
  type Database,
} from "@amazonxbaj/db";
import { createTestDatabase, type TestDatabase } from "@amazonxbaj/db/testing";
import { FINANCE_SUMMARY_FIXTURE, ORDER_FIXTURES } from "@amazonxbaj/shared/testing";
import { createSpApiLogger, financialSummarySchema, SpApiError } from "@amazonxbaj/spapi";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  summaryPeriods,
  syncAllAccountsFinanceSummaries,
  type FinanceSummaryClient,
} from "../sync/finance-summary-sync.js";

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

/** Returns the synthetic summaries for every month, re-dated to the requested period. */
function summaryClient(fail = false): FinanceSummaryClient & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async listFinancialSummaries({ periodStart, periodEnd }) {
      calls.push(`${periodStart}..${periodEnd}`);
      if (fail) throw new SpApiError({ status: 503, errors: [{ message: "Service unavailable" }] });
      return FINANCE_SUMMARY_FIXTURE.payload.summaries.map((s) =>
        financialSummarySchema.parse({ ...structuredClone(s), periodStart, periodEnd }),
      );
    },
  };
}

const deps = (db: Database, client: FinanceSummaryClient, now: string) => ({
  db,
  createClient: () => client,
  logger: silentLogger,
  now: () => new Date(now),
});

describe("summaryPeriods", () => {
  it("ends at yesterday in India time, whatever the machine time zone", () => {
    // 1 Dec 2026, 00:10 in India is still 30 Nov in UTC: yesterday in India is 30 Nov.
    expect(summaryPeriods(new Date("2026-11-30T18:40:00.000Z"), null, false)).toEqual([
      { periodStart: "2026-10-01", periodEnd: "2026-10-31" },
      { periodStart: "2026-11-01", periodEnd: "2026-11-30" },
    ]);
    // Mid-month: the previous month in full, the current one up to yesterday.
    expect(summaryPeriods(new Date("2026-12-15T06:00:00.000Z"), null, false)).toEqual([
      { periodStart: "2026-11-01", periodEnd: "2026-11-30" },
      { periodStart: "2026-12-01", periodEnd: "2026-12-14" },
    ]);
    // First run: back to the month of the earliest order, across a year end.
    expect(
      summaryPeriods(new Date("2027-01-10T06:00:00.000Z"), "2026-10-28", true).map(
        (p) => p.periodStart,
      ),
    ).toEqual(["2026-10-01", "2026-11-01", "2026-12-01", "2027-01-01"]);
  });
});

describe("finance summary sync", () => {
  it("fetches from the earliest order month first, then only the last two months", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Summary store");
    const order = ORDER_FIXTURES[0];
    if (!order) throw new Error("fixture missing");
    await saveOrder(db, account.id, { ...order, createdTime: "2026-09-20T10:00:00.000Z" });

    const first = summaryClient();
    const [firstResult] = await syncAllAccountsFinanceSummaries(
      deps(db, first, "2026-12-15T06:00:00.000Z"),
    );
    expect(firstResult).toMatchObject({ status: "success" });
    expect(first.calls).toEqual([
      "2026-09-01..2026-09-30",
      "2026-10-01..2026-10-31",
      "2026-11-01..2026-11-30",
      "2026-12-01..2026-12-14",
    ]);
    const november = await getFinancialSummaryMonth(db, account.id, "2026-11-01");
    expect(november.map((s) => s.netProceedsMinor)).toEqual([85025n, 150000n]);

    const later = summaryClient();
    await syncAllAccountsFinanceSummaries(deps(db, later, "2026-12-16T06:00:00.000Z"));
    expect(later.calls).toEqual(["2026-11-01..2026-11-30", "2026-12-01..2026-12-15"]);
    // The current month was replaced, not duplicated, as its end date moved.
    const december = await getFinancialSummaryMonth(db, account.id, "2026-12-01");
    expect(december.map((s) => s.periodEnd)).toEqual(["2026-12-15", "2026-12-15"]);
  });

  it("records a failure and keeps the stored months", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Failing store");
    await syncAllAccountsFinanceSummaries(deps(db, summaryClient(), "2026-12-15T06:00:00.000Z"));

    const [result] = await syncAllAccountsFinanceSummaries(
      deps(db, summaryClient(true), "2026-12-16T06:00:00.000Z"),
    );
    expect(result).toMatchObject({ status: "failed", months: [] });
    expect(await getFinancialSummaryMonth(db, account.id, "2026-11-01")).toHaveLength(2);
    const health = await listSyncHealth(db, account.id, new Date("2026-12-16T06:00:00.000Z"));
    expect(health.find((r) => r.stream === "finances_summary")).toMatchObject({ status: "error" });
  });
});
