import type { Database } from "./db.ts";
import { refreshOrderDisplayStatus } from "./display-status.ts";
import { inArray } from "drizzle-orm";
import { orderReturns, rawPayloads, type ReturnFulfillmentType } from "./schema.ts";

export interface OrderReturnInput {
  fulfillmentType: ReturnFulfillmentType;
  amazonOrderId: string;
  sku: string;
  asin: string | null;
  returnEventId: string;
  returnDate: Date | null;
  quantity: number | null;
  reason: string | null;
  status: string | null;
  resolution: string | null;
  rmaId: string | null;
  refundAmountMinor: bigint | null;
  currency: string | null;
  reportType: string;
}

/**
 * Upserts return events keyed on (seller, fulfillment type, order, sku, return event), so
 * re-running a returns sync updates rows instead of duplicating them. Returns the rows written.
 */
export async function saveOrderReturns(
  db: Database,
  sellerAccountId: string,
  returns: readonly OrderReturnInput[],
): Promise<number> {
  if (returns.length === 0) return 0;
  const now = new Date();

  await db.transaction(async (tx) => {
    for (const input of returns) {
      const values = { sellerAccountId, ...input };
      await tx
        .insert(orderReturns)
        .values(values)
        .onConflictDoUpdate({
          target: [
            orderReturns.sellerAccountId,
            orderReturns.fulfillmentType,
            orderReturns.amazonOrderId,
            orderReturns.sku,
            orderReturns.returnEventId,
          ],
          set: {
            asin: input.asin,
            returnDate: input.returnDate,
            quantity: input.quantity,
            reason: input.reason,
            status: input.status,
            resolution: input.resolution,
            rmaId: input.rmaId,
            refundAmountMinor: input.refundAmountMinor,
            currency: input.currency,
            reportType: input.reportType,
            updatedAt: now,
          },
        });
    }

    await refreshOrderDisplayStatus(
      tx,
      sellerAccountId,
      returns.map((input) => input.amazonOrderId),
    );
  });

  return returns.length;
}

export interface StoredReportRow {
  sellerAccountId: string;
  source: string;
  payload: unknown;
}

/** Raw report rows saved by the returns sync for the given sources (for backfills). */
export async function listStoredReportRows(
  db: Database,
  sources: readonly string[],
): Promise<StoredReportRow[]> {
  if (sources.length === 0) return [];
  return db
    .select({
      sellerAccountId: rawPayloads.sellerAccountId,
      source: rawPayloads.source,
      payload: rawPayloads.payload,
    })
    .from(rawPayloads)
    .where(inArray(rawPayloads.source, [...sources]));
}
