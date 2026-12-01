// Synthetic data only: invented order IDs and payloads.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  countOrderSyncFailures,
  ensureSellerAccount,
  listUnresolvedOrderSyncFailures,
  pruneResolvedOrderSyncFailures,
  recordOrderSyncFailure,
  resolveOrderSyncFailure,
} from "../index.ts";
import { createTestDatabase, type TestDatabase } from "../testing.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

describe("order sync failure counts and pruning", () => {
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

  it("counts quarantined and retrying rows per account, and prunes only old resolved rows", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason ?? "PostgreSQL unreachable");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Failures store");
    const other = await ensureSellerAccount(db, "Other store");
    const fail = (sellerAccountId: string, amazonOrderId: string, quarantineAfter: number) =>
      recordOrderSyncFailure(db, {
        sellerAccountId,
        amazonOrderId,
        orderLastUpdatedTime: null,
        errorMessage: "synthetic failure",
        payload: { orderId: amazonOrderId },
        quarantineAfter,
      });

    await fail(account.id, "408-SYNTH-Q1", 1);
    await fail(account.id, "408-SYNTH-Q2", 1);
    await fail(account.id, "408-SYNTH-R1", 3);
    await fail(account.id, "408-SYNTH-DONE", 3);
    await resolveOrderSyncFailure(db, account.id, "408-SYNTH-DONE");
    await fail(other.id, "408-SYNTH-Q1", 1);

    expect(await countOrderSyncFailures(db, account.id)).toEqual({ quarantined: 2, retrying: 1 });
    expect(await countOrderSyncFailures(db, other.id)).toEqual({ quarantined: 1, retrying: 0 });

    // Resolved today: kept until the retention period has passed.
    expect(await pruneResolvedOrderSyncFailures(db, { retentionDays: 30 })).toBe(0);
    const later = new Date(Date.now() + 31 * DAY_MS);
    expect(await pruneResolvedOrderSyncFailures(db, { retentionDays: 30, now: later })).toBe(1);
    // Unresolved rows (quarantined or retrying) are never pruned, however old.
    expect(await listUnresolvedOrderSyncFailures(db, account.id)).toHaveLength(3);
    expect(await countOrderSyncFailures(db, account.id)).toEqual({ quarantined: 2, retrying: 1 });

    // A pruned order that fails again starts over as a first failure.
    const again = await fail(account.id, "408-SYNTH-DONE", 3);
    expect(again).toMatchObject({ failureCount: 1, quarantinedAt: null, resolvedAt: null });

    await expect(pruneResolvedOrderSyncFailures(db, { retentionDays: 0 })).rejects.toThrow(
      "retentionDays",
    );
  });
});
