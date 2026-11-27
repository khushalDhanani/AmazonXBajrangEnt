import { count, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  acquireLease,
  ensureSellerAccount,
  markSyncFailure,
  markSyncSuccess,
  releaseLease,
  renewLease,
  sellerAccounts,
  syncState,
} from "../index.ts";
import { createTestDatabase, type TestDatabase } from "../testing.ts";

let testDb: TestDatabase | null = null;
let skipReason: string | null = null;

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

async function readState(db: TestDatabase["db"], accountId: string) {
  const [row] = await db.select().from(syncState).where(eq(syncState.sellerAccountId, accountId));
  return row;
}

describe("createTestDatabase", () => {
  it("creates a migrated database and drop() removes it", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason ?? "PostgreSQL unreachable");

    const name = new URL(testDb.connectionString).pathname.slice(1);
    const tables = await testDb.pool.query(
      `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'sync_state'`,
    );
    expect(tables.rowCount).toBe(1);

    await testDb.drop();
    const other = await createTestDatabase();
    try {
      const exists = await other.pool.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [name]);
      expect(exists.rowCount).toBe(0);
    } finally {
      await other.drop();
    }
    testDb = null;
  });
});

describe("ensureSellerAccount", () => {
  it("creates the account once and returns the same row on repeat calls", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason ?? "PostgreSQL unreachable");
    const { db } = testDb;

    const first = await ensureSellerAccount(db, "My store");
    const second = await ensureSellerAccount(db, "  My store ");
    expect(second).toEqual(first);

    const [total] = await db.select({ value: count() }).from(sellerAccounts);
    expect(total?.value).toBe(1);
    await expect(ensureSellerAccount(db, "   ")).rejects.toThrow();
  });
});

describe("sync_state leases", () => {
  it("inserts the row on first acquire and refuses while the lease is held", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason ?? "PostgreSQL unreachable");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Lease store");

    const lease = await acquireLease(db, account.id, "orders", 600);
    expect(lease).not.toBeNull();
    expect(lease?.cursorTime).toBeNull();

    expect(await acquireLease(db, account.id, "orders", 600)).toBeNull();
    // Different stream has its own lease row.
    expect(await acquireLease(db, account.id, "finances", 600)).not.toBeNull();
  });

  it("acquires an expired lease and allows a single winner under concurrency", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason ?? "PostgreSQL unreachable");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Expired store");

    await acquireLease(db, account.id, "orders", 600);
    await db
      .update(syncState)
      .set({ leaseUntil: new Date(Date.now() - 60_000) })
      .where(eq(syncState.sellerAccountId, account.id));

    const results = await Promise.all(
      Array.from({ length: 5 }, () => acquireLease(db, account.id, "orders", 600)),
    );
    expect(results.filter((r) => r !== null)).toHaveLength(1);
  });

  it("renews only an active lease and release clears it", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason ?? "PostgreSQL unreachable");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Renew store");

    const lease = await acquireLease(db, account.id, "orders", 60);
    expect(await renewLease(db, account.id, "orders", 600)).toBe(true);
    const renewed = await readState(db, account.id);
    expect(renewed?.leaseUntil?.getTime()).toBeGreaterThan(lease?.leaseUntil.getTime() ?? 0);

    await releaseLease(db, account.id, "orders");
    expect((await readState(db, account.id))?.leaseUntil).toBeNull();
    expect(await renewLease(db, account.id, "orders", 600)).toBe(false);
    expect(await acquireLease(db, account.id, "orders", 600)).not.toBeNull();
    await expect(acquireLease(db, account.id, "orders", 0)).rejects.toThrow();
  });

  it("markSyncSuccess moves the cursor and clears last_error; markSyncFailure keeps the cursor", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason ?? "PostgreSQL unreachable");
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Cursor store");
    await acquireLease(db, account.id, "orders", 600);

    const cursor = new Date("2026-11-20T10:00:00.000Z");
    await markSyncFailure(db, account.id, "orders", "first failure");
    await markSyncSuccess(db, account.id, "orders", cursor);
    let state = await readState(db, account.id);
    expect(state?.cursorTime?.toISOString()).toBe(cursor.toISOString());
    expect(state?.lastError).toBeNull();
    expect(state?.lastSuccessAt).toBeInstanceOf(Date);

    await markSyncFailure(db, account.id, "orders", "boom");
    state = await readState(db, account.id);
    expect(state?.cursorTime?.toISOString()).toBe(cursor.toISOString());
    expect(state?.lastError).toBe("boom");

    const reacquired = await acquireLease(db, account.id, "orders", 600);
    expect(reacquired).toBeNull();
    await releaseLease(db, account.id, "orders");
    expect((await acquireLease(db, account.id, "orders", 600))?.cursorTime?.toISOString()).toBe(
      cursor.toISOString(),
    );

    await expect(markSyncSuccess(db, account.id, "reports", cursor)).rejects.toThrow();
  });
});
