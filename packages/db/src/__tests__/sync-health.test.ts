// Synthetic data only: invented account names and error messages.
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureSellerAccount, listSyncHealth, syncState } from "../index.ts";
import { createTestDatabase, type TestDatabase } from "../testing.ts";

const NOW = new Date("2026-11-30T12:00:00.000Z");
const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

describe("listSyncHealth", () => {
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

  it("gives each job its status, per seller account", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason ?? "PostgreSQL unreachable");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Health store");
    const other = await ensureSellerAccount(db, "Other store");
    const row = (stream: string, lastSuccessAt: Date | null, lastError: string | null = null) => ({
      sellerAccountId: account.id,
      stream: stream as typeof syncState.$inferInsert.stream,
      lastSuccessAt,
      lastError,
    });
    await db.insert(syncState).values([
      // Exactly twice the 15-minute interval: still OK.
      row("orders", minutesAgo(30)),
      // Just over twice the 60-minute interval.
      row("finances", minutesAgo(121)),
      // Daily job: just under 48 hours is still OK.
      row("finances_summary", minutesAgo(48 * 60 - 1)),
      // Daily balances job: just over 48 hours is stale.
      row("finances_balances", minutesAgo(48 * 60 + 1)),
      // A failed run keeps its old success time but shows the error.
      row("returns_report:GET_SYN_MFN", minutesAgo(10), "Synthetic report failure"),
      row("returns_report:GET_SYN_FBA", null),
      // Listings run by hand: never stale.
      row("listings", minutesAgo(3 * 24 * 60)),
      // The old returns row is no longer written: left out.
      row("returns", null, "Synthetic old failure"),
      {
        sellerAccountId: other.id,
        stream: "orders" as const,
        lastSuccessAt: null,
        lastError: "Other seller failure",
      },
      // Only the old returns row: its stale error must not show.
      {
        sellerAccountId: other.id,
        stream: "returns" as const,
        lastSuccessAt: null,
        lastError: "Synthetic old failure",
      },
    ]);

    expect(
      (await listSyncHealth(db, account.id, NOW)).map((r) => [r.stream, r.status, r.lastError]),
    ).toEqual([
      ["orders", "ok", null],
      ["finances", "stale", null],
      ["finances_summary", "ok", null],
      ["finances_balances", "stale", null],
      ["returns_report:GET_SYN_FBA", "never_run", null],
      ["returns_report:GET_SYN_MFN", "error", "Synthetic report failure"],
      ["listings", "manual", null],
    ]);

    // Once the error clears, a returns report with no success for over 48 hours is stale.
    await db
      .update(syncState)
      .set({ lastError: null })
      .where(eq(syncState.stream, "returns_report:GET_SYN_MFN"));
    const later = await listSyncHealth(db, account.id, new Date(NOW.getTime() + 48 * 60 * 60_000));
    expect(later.find((r) => r.stream === "returns_report:GET_SYN_MFN")?.status).toBe("stale");
    expect(later.find((r) => r.stream === "finances_summary")?.status).toBe("stale");

    // Another seller: its own orders error only; returns shows as one never-run row.
    expect((await listSyncHealth(db, other.id, NOW)).map((r) => [r.stream, r.status])).toEqual([
      ["orders", "error"],
      ["finances", "never_run"],
      ["finances_summary", "never_run"],
      ["finances_balances", "never_run"],
      ["returns", "never_run"],
      ["listings", "never_run"],
    ]);
  });
});
