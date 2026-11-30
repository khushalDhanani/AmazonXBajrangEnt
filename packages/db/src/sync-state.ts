import { and, eq, gt, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import type { Database } from "./db.ts";
import { syncState, type SyncStream } from "./schema.ts";

export interface SyncLease {
  cursorTime: Date | null;
  leaseUntil: Date;
}

function assertTtlSeconds(ttlSeconds: number): void {
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 1) {
    throw new Error("ttlSeconds must be a positive integer");
  }
}

function leaseExpiry(ttlSeconds: number) {
  return sql`now() + ${ttlSeconds}::integer * interval '1 second'`;
}

function streamRow(sellerAccountId: string, stream: SyncStream) {
  return and(eq(syncState.sellerAccountId, sellerAccountId), eq(syncState.stream, stream));
}

/**
 * Atomically takes the lease for (account, stream), inserting the sync_state row if missing.
 * Succeeds only when lease_until is NULL or in the past (database clock). Returns null when held.
 */
export async function acquireLease(
  db: Database,
  sellerAccountId: string,
  stream: SyncStream,
  ttlSeconds: number,
): Promise<SyncLease | null> {
  assertTtlSeconds(ttlSeconds);

  const [row] = await db
    .insert(syncState)
    .values({ sellerAccountId, stream, leaseUntil: leaseExpiry(ttlSeconds) })
    .onConflictDoUpdate({
      target: [syncState.sellerAccountId, syncState.stream],
      set: { leaseUntil: leaseExpiry(ttlSeconds), updatedAt: sql`now()` },
      setWhere: sql`${syncState.leaseUntil} IS NULL OR ${syncState.leaseUntil} < now()`,
    })
    .returning({ cursorTime: syncState.cursorTime, leaseUntil: syncState.leaseUntil });

  if (!row?.leaseUntil) {
    return null;
  }
  return { cursorTime: row.cursorTime, leaseUntil: row.leaseUntil };
}

/**
 * Extends a lease that is still active. Returns false if the lease has already expired or been released.
 */
export async function renewLease(
  db: Database,
  sellerAccountId: string,
  stream: SyncStream,
  ttlSeconds: number,
): Promise<boolean> {
  assertTtlSeconds(ttlSeconds);

  const rows = await db
    .update(syncState)
    .set({ leaseUntil: leaseExpiry(ttlSeconds), updatedAt: sql`now()` })
    .where(and(streamRow(sellerAccountId, stream), gt(syncState.leaseUntil, sql`now()`)))
    .returning({ id: syncState.id });
  return rows.length > 0;
}

export async function releaseLease(
  db: Database,
  sellerAccountId: string,
  stream: SyncStream,
): Promise<void> {
  await db
    .update(syncState)
    .set({ leaseUntil: null, updatedAt: sql`now()` })
    .where(streamRow(sellerAccountId, stream));
}

async function updateExistingRow(
  db: Database,
  sellerAccountId: string,
  stream: SyncStream,
  values: PgUpdateSetSource<typeof syncState>,
): Promise<void> {
  const rows = await db
    .update(syncState)
    .set({ ...values, updatedAt: sql`now()` })
    .where(streamRow(sellerAccountId, stream))
    .returning({ id: syncState.id });
  if (rows.length === 0) {
    throw new Error(`No sync_state row for stream "${stream}"`);
  }
}

/**
 * Records a fully successful run: moves cursor_time, sets last_success_at and clears last_error.
 */
export async function markSyncSuccess(
  db: Database,
  sellerAccountId: string,
  stream: SyncStream,
  cursorTime: Date,
): Promise<void> {
  await updateExistingRow(db, sellerAccountId, stream, {
    cursorTime,
    lastSuccessAt: sql`now()`,
    lastError: null,
  });
}

/**
 * Records a failed run. Stores only the given message; cursor_time is left unchanged.
 */
export async function markSyncFailure(
  db: Database,
  sellerAccountId: string,
  stream: SyncStream,
  message: string,
): Promise<void> {
  await updateExistingRow(db, sellerAccountId, stream, { lastError: message });
}

/**
 * Monotonically advances cursor_time without modifying last_success_at or last_error.
 * Never moves cursor_time backwards.
 */
export async function advanceSyncCursor(
  db: Database,
  sellerAccountId: string,
  stream: SyncStream,
  cursorTime: Date,
): Promise<void> {
  const iso = cursorTime.toISOString();
  await updateExistingRow(db, sellerAccountId, stream, {
    cursorTime: sql`GREATEST(${syncState.cursorTime}, ${iso}::timestamptz)`,
  });
}

/** The stream's cursor (high-water mark) without taking a lease, or null when never set. */
export async function readSyncCursor(
  db: Database,
  sellerAccountId: string,
  stream: SyncStream,
): Promise<Date | null> {
  const [row] = await db
    .select({ cursorTime: syncState.cursorTime })
    .from(syncState)
    .where(and(eq(syncState.sellerAccountId, sellerAccountId), eq(syncState.stream, stream)))
    .limit(1);
  return row?.cursorTime ?? null;
}
