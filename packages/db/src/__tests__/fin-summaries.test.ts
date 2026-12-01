// Synthetic data only: invented account names and amounts.
import { FINANCE_SUMMARY_FIXTURE } from "@amazonxbaj/shared/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ensureSellerAccount,
  getFinancialSummaryMonth,
  listFinancialSummaryMonths,
  saveFinancialSummaries,
  type FinancialSummaryInput,
} from "../index.ts";
import { createTestDatabase, type TestDatabase } from "../testing.ts";

const MARKETPLACE = "A21TJRUUN4KGV";
const fixture = (): FinancialSummaryInput[] =>
  structuredClone(FINANCE_SUMMARY_FIXTURE.payload.summaries) as unknown as FinancialSummaryInput[];
const november = (summaries: FinancialSummaryInput[], periodEnd = "2026-11-30") => ({
  marketplaceId: MARKETPLACE,
  periodStart: "2026-11-01",
  periodEnd,
  summaries,
  fetchedAt: new Date("2026-12-01T00:00:00.000Z"),
});

describe("financial summaries", () => {
  let testDb: TestDatabase | null = null;
  let skipReason: string | null = null;

  beforeAll(async () => {
    try {
      testDb = await createTestDatabase();
    } catch (error) {
      skipReason = error instanceof Error ? error.message : String(error);
    }
  });

  afterAll(async () => {
    await testDb?.drop();
  });

  it("stores the breakdown tree in exact paise and replaces a month on re-fetch", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason ?? "PostgreSQL unreachable");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Summary store");
    const other = await ensureSellerAccount(db, "Other store");

    expect(await saveFinancialSummaries(db, account.id, november(fixture()))).toBe(2);
    await saveFinancialSummaries(db, other.id, november(fixture()));

    const stored = await getFinancialSummaryMonth(db, account.id, "2026-11-01");
    expect(stored.map((s) => [s.accountType, s.netProceedsMinor])).toEqual([
      ["COD_FEES", 85025n],
      ["ELECTRONIC_TRANSACTIONS", 150000n],
    ]);
    expect(stored[1]?.lines.map((l) => [l.path, l.depth, l.amountMinor])).toEqual([
      ["AMAZON_SERVICE_CHARGES_AND_FEES", 0, -50000n],
      ["AMAZON_SERVICE_CHARGES_AND_FEES/ADVERTISING", 1, -12000n],
      ["AMAZON_SERVICE_CHARGES_AND_FEES/AMAZON_FEES", 1, -38000n],
      ["EARNINGS", 0, 200000n],
      ["EARNINGS/SALES", 1, 200000n],
    ]);

    // A later fetch of the same month (period end moved, one account type gone, a figure changed)
    // leaves exactly Amazon's latest figures, and another seller's rows are untouched.
    const [cod] = fixture();
    if (!cod) throw new Error("fixture missing");
    cod.netProceeds = { currencyAmount: 900.1, currencyCode: "INR" };
    cod.breakdowns = [
      {
        breakdownType: "EARNINGS",
        breakdownAmount: { currencyAmount: 900.1, currencyCode: "INR" },
        breakdowns: null,
      },
    ];
    await saveFinancialSummaries(db, account.id, november([cod], "2026-11-29"));
    const replaced = await getFinancialSummaryMonth(db, account.id, "2026-11-01");
    expect(replaced).toHaveLength(1);
    expect(replaced[0]).toMatchObject({ periodEnd: "2026-11-29", netProceedsMinor: 90010n });
    expect(replaced[0]?.lines.map((l) => l.path)).toEqual(["EARNINGS"]);
    expect(await getFinancialSummaryMonth(db, other.id, "2026-11-01")).toHaveLength(2);

    expect(await listFinancialSummaryMonths(db, account.id)).toEqual(["2026-11-01"]);
    expect(await getFinancialSummaryMonth(db, account.id, "2026-10-01")).toEqual([]);
  });

  it("rejects amounts it cannot store exactly and keeps the earlier month intact", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason ?? "PostgreSQL unreachable");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Strict store");
    await saveFinancialSummaries(db, account.id, november(fixture()));

    const tooPrecise = fixture();
    const first = tooPrecise[0];
    if (!first) throw new Error("fixture missing");
    first.netProceeds = { currencyAmount: 1.005, currencyCode: "INR" };
    await expect(saveFinancialSummaries(db, account.id, november(tooPrecise))).rejects.toThrow(
      /decimal places/,
    );

    const missing = fixture();
    const second = missing[1];
    if (!second) throw new Error("fixture missing");
    second.netProceeds = { currencyAmount: null, currencyCode: "INR" };
    await expect(saveFinancialSummaries(db, account.id, november(missing))).rejects.toThrow(
      /amount or currency missing/,
    );

    expect(await getFinancialSummaryMonth(db, account.id, "2026-11-01")).toHaveLength(2);
  });
});
