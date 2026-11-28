import { and, asc, eq, isNull, sql } from "drizzle-orm";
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
