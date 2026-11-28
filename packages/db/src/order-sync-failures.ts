import { and, asc, eq, isNotNull, isNull, lt, sql } from "drizzle-orm";
import type { Database } from "./db.ts";
import { redactPii } from "./redact.ts";
import { orderSyncFailures } from "./schema.ts";

export interface OrderSyncFailureRecord {
  id: string;
  sellerAccountId: string;
  amazonOrderId: string;
  orderLastUpdatedTime: Date | null;
  errorMessage: string;
  payload: unknown;
  failureCount: number;
  firstFailedAt: Date;
  lastFailedAt: Date;
  quarantinedAt: Date | null;
  resolvedAt: Date | null;
}

export interface RecordOrderSyncFailureInput {
  sellerAccountId: string;
  amazonOrderId: string;
  orderLastUpdatedTime: Date | null;
  errorMessage: string;
  payload: unknown;
  quarantineAfter: number;
}

/**
 * Records or increments a failed order in the dead-letter table (`order_sync_failures`),
 * redacting any buyer/recipient PII from the stored payload and setting `quarantinedAt`
 * once `failureCount` reaches `quarantineAfter`.
 */
export async function recordOrderSyncFailure(
  db: Database,
  input: RecordOrderSyncFailureInput,
): Promise<OrderSyncFailureRecord> {
  if (!Number.isInteger(input.quarantineAfter) || input.quarantineAfter < 1) {
    throw new Error("quarantineAfter must be a positive integer");
  }

  const sanitizedPayload = redactPii(input.payload);
  const quarantineAfter = input.quarantineAfter;

  const [row] = await db
    .insert(orderSyncFailures)
    .values({
      sellerAccountId: input.sellerAccountId,
      amazonOrderId: input.amazonOrderId,
      orderLastUpdatedTime: input.orderLastUpdatedTime,
      errorMessage: input.errorMessage,
      payload: sanitizedPayload,
      failureCount: 1,
      quarantinedAt: quarantineAfter <= 1 ? new Date() : null,
    })
    .onConflictDoUpdate({
      target: [orderSyncFailures.sellerAccountId, orderSyncFailures.amazonOrderId],
      set: {
        orderLastUpdatedTime: input.orderLastUpdatedTime,
        errorMessage: input.errorMessage,
        payload: sanitizedPayload,
        failureCount: sql`CASE WHEN ${orderSyncFailures.resolvedAt} IS NOT NULL THEN 1 ELSE ${orderSyncFailures.failureCount} + 1 END`,
        firstFailedAt: sql`CASE WHEN ${orderSyncFailures.resolvedAt} IS NOT NULL THEN now() ELSE ${orderSyncFailures.firstFailedAt} END`,
        lastFailedAt: sql`now()`,
        quarantinedAt: sql`CASE
          WHEN ${orderSyncFailures.resolvedAt} IS NOT NULL THEN
            CASE WHEN ${quarantineAfter}::integer <= 1 THEN now() ELSE NULL END
          ELSE COALESCE(
            ${orderSyncFailures.quarantinedAt},
            CASE WHEN ${orderSyncFailures.failureCount} + 1 >= ${quarantineAfter}::integer THEN now() ELSE NULL END
          )
        END`,
        resolvedAt: null,
        updatedAt: sql`now()`,
      },
    })
    .returning();

  if (!row) {
    throw new Error(`Failed to record order sync failure for ${input.amazonOrderId}`);
  }
  return row;
}

/**
 * Lists all unresolved dead-letter order records for a seller account (both pending retries and
 * quarantined rows).
 */
export async function listUnresolvedOrderSyncFailures(
  db: Database,
  sellerAccountId: string,
): Promise<OrderSyncFailureRecord[]> {
  return db
    .select()
    .from(orderSyncFailures)
    .where(
      and(
        eq(orderSyncFailures.sellerAccountId, sellerAccountId),
        isNull(orderSyncFailures.resolvedAt),
      ),
    )
    .orderBy(asc(orderSyncFailures.firstFailedAt));
}

/**
 * Marks an unresolved dead-letter order record as resolved after a successful save.
 */
export async function resolveOrderSyncFailure(
  db: Database,
  sellerAccountId: string,
  amazonOrderId: string,
): Promise<void> {
  await db
    .update(orderSyncFailures)
    .set({ resolvedAt: sql`now()`, updatedAt: sql`now()` })
    .where(
      and(
        eq(orderSyncFailures.sellerAccountId, sellerAccountId),
        eq(orderSyncFailures.amazonOrderId, amazonOrderId),
        isNull(orderSyncFailures.resolvedAt),
      ),
    );
}

/** Unresolved dead-letter orders for one seller account. */
export interface OrderSyncFailureCounts {
  /** Skipped by the sync until Amazon sends a newer update of the order. */
  quarantined: number;
  /** Failed, and retried at the start of each sync run. */
  retrying: number;
}

export async function countOrderSyncFailures(
  db: Database,
  sellerAccountId: string,
): Promise<OrderSyncFailureCounts> {
  const [row] = await db
    .select({
      quarantined: sql<number>`count(*) filter (where ${orderSyncFailures.quarantinedAt} is not null)::int`,
      retrying: sql<number>`count(*) filter (where ${orderSyncFailures.quarantinedAt} is null)::int`,
    })
    .from(orderSyncFailures)
    .where(
      and(
        eq(orderSyncFailures.sellerAccountId, sellerAccountId),
        isNull(orderSyncFailures.resolvedAt),
      ),
    );
  return { quarantined: row?.quarantined ?? 0, retrying: row?.retrying ?? 0 };
}

/**
 * Deletes dead-letter rows (and their stored payloads) that were resolved more than
 * `retentionDays` ago. Unresolved rows are never deleted: the sync still needs them. A pruned
 * order that fails again starts a new row, exactly as a resolved row would be reset.
 */
export async function pruneResolvedOrderSyncFailures(
  db: Database,
  options: { retentionDays: number; now?: Date },
): Promise<number> {
  if (!Number.isInteger(options.retentionDays) || options.retentionDays < 1) {
    throw new Error("retentionDays must be a positive integer");
  }
  const cutoff = new Date(
    (options.now ?? new Date()).getTime() - options.retentionDays * 24 * 60 * 60 * 1000,
  );
  const deleted = await db
    .delete(orderSyncFailures)
    .where(and(isNotNull(orderSyncFailures.resolvedAt), lt(orderSyncFailures.resolvedAt, cutoff)))
    .returning({ id: orderSyncFailures.id });
  return deleted.length;
}
