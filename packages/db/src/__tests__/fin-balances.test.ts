// Synthetic data only: invented account names and amounts.
import { FINANCE_BALANCES_FIXTURE } from "@amazonxbaj/shared/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ensureSellerAccount,
  getLatestFinancialBalances,
  saveFinancialBalances,
  type BalanceInput,
} from "../index.ts";
import { createTestDatabase, type TestDatabase } from "../testing.ts";

const MARKETPLACE = "A21TJRUUN4KGV";
const fixture = (): BalanceInput[] =>
  structuredClone(FINANCE_BALANCES_FIXTURE.balances) as unknown as BalanceInput[];
const day = (snapshotDate: string, balances: BalanceInput[]) => ({
  marketplaceId: MARKETPLACE,
  snapshotDate,
  balances,
  fetchedAt: new Date(`${snapshotDate}T04:00:00.000Z`),
});

describe("financial balances", () => {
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

  it("stores the balance tree in exact paise, keeps one snapshot per day and reads the latest", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason ?? "PostgreSQL unreachable");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Balance store");
    const other = await ensureSellerAccount(db, "Other store");

    expect(await getLatestFinancialBalances(db, account.id)).toEqual([]);
    expect(await saveFinancialBalances(db, account.id, day("2026-11-30", fixture()))).toBe(10);
    await saveFinancialBalances(db, other.id, day("2026-12-02", fixture()));

    // Same day again with a changed amount: the day is replaced, not duplicated.
    const changed = fixture();
    const total = changed[0];
    if (!total?.amount) throw new Error("fixture missing");
    total.amount = { currencyAmount: 0.1, currencyCode: "INR" };
    await saveFinancialBalances(db, account.id, day("2026-12-01", fixture()));
    await saveFinancialBalances(db, account.id, day("2026-12-01", changed));

    const latest = await getLatestFinancialBalances(db, account.id);
    // Sub-balances carry no partnerMetadata (live shape): they are filed under their TOTAL's type.
    expect(latest.map((b) => [b.accountType, b.path, b.depth, b.amountMinor])).toEqual([
      ["COD_FEES", "TOTAL", 0, 10n],
      ["COD_FEES", "TOTAL/AVAILABLE", 1, 25000n],
      ["COD_FEES", "TOTAL/RESERVED", 1, 5000n],
      ["COD_FEES", "TOTAL/RESERVED/ACCOUNT_LEVEL_RESERVE", 2, 0n],
      ["COD_FEES", "TOTAL/RESERVED/DEFERRED", 2, 5000n],
      ["ELECTRONIC_TRANSACTIONS", "TOTAL", 0, 125075n],
      ["ELECTRONIC_TRANSACTIONS", "TOTAL/AVAILABLE", 1, 100050n],
      ["ELECTRONIC_TRANSACTIONS", "TOTAL/RESERVED", 1, 25025n],
      ["ELECTRONIC_TRANSACTIONS", "TOTAL/RESERVED/ACCOUNT_LEVEL_RESERVE", 2, 5000n],
      ["ELECTRONIC_TRANSACTIONS", "TOTAL/RESERVED/DEFERRED", 2, 20025n],
    ]);
    expect(latest.every((b) => b.snapshotDate === "2026-12-01")).toBe(true);
    expect(latest[0]).toMatchObject({
      currency: "INR",
      lastUpdatedTime: "2026-12-01T09:30:00.000+05:30",
    });
  });

  it("rejects bad input without touching the stored day", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason ?? "PostgreSQL unreachable");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Strict store");
    await saveFinancialBalances(db, account.id, day("2026-12-01", fixture()));

    const withAmount = (amount: BalanceInput["amount"]): BalanceInput[] => {
      const balances = fixture();
      const reserved = balances[0]?.balances?.[1];
      if (!reserved) throw new Error("fixture missing");
      (reserved as { amount: BalanceInput["amount"] }).amount = amount;
      return balances;
    };
    const otherMarketplace = fixture();
    const first = otherMarketplace[0];
    if (!first?.partnerMetadata) throw new Error("fixture missing");
    first.partnerMetadata = { ...first.partnerMetadata, marketplaceId: "A1VC38T7YXB528" };
    const noAccountType = fixture();
    const top = noAccountType[0];
    if (!top) throw new Error("fixture missing");
    top.partnerMetadata = null;

    for (const [balances, message] of [
      [withAmount({ currencyAmount: 1.005, currencyCode: "INR" }), /decimal/i],
      [withAmount(null), /amount or currency missing/],
      [otherMarketplace, /marketplace A1VC38T7YXB528/],
      [noAccountType, /no account type/],
    ] as const) {
      await expect(
        saveFinancialBalances(db, account.id, day("2026-12-01", [...balances])),
      ).rejects.toThrow(message);
    }
    expect(await getLatestFinancialBalances(db, account.id)).toHaveLength(10);
  });
});
