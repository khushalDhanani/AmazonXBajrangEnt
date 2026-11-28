import { and, eq, isNotNull } from "drizzle-orm";
import type { Database } from "./db.ts";
import { catalogItems, finBreakdownLines, listingItems, orderItems, orders } from "./schema.ts";

export type CatalogFetchStatus = "ok" | "not_found" | "error";

/** One searchListingsItems item (`includedData=summaries`), as returned by Amazon. */
export interface ListingItemInput {
  sku: string;
  summaries?:
    | {
        marketplaceId: string;
        asin?: string | null;
        itemName?: string | null;
        status?: string[] | null;
        productType?: string | null;
        conditionType?: string | null;
        createdDate?: string | null;
        lastUpdatedDate?: string | null;
      }[]
    | null;
}

function optionalDate(value: string | null | undefined, label: string): Date | null {
  if (value === null || value === undefined) return null;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) throw new Error(`${label} is not a valid date-time: ${value}`);
  return new Date(ms);
}

function text(value: string | null | undefined): string | null {
  return value?.trim() ? value.trim() : null;
}

/**
 * Upserts listing items for one marketplace and marks them seen at `seenAt` (the run start).
 * Only the summary for `marketplaceId` is used; a missing summary leaves every field null.
 */
export async function saveListingItems(
  db: Database,
  sellerAccountId: string,
  marketplaceId: string,
  items: readonly ListingItemInput[],
  seenAt: Date,
): Promise<number> {
  for (const item of items) {
    const sku = item.sku.trim();
    if (!sku) throw new Error("Listing item is missing sku");
    const summary = item.summaries?.find((s) => s.marketplaceId === marketplaceId);
    const fields = {
      asin: text(summary?.asin),
      itemName: text(summary?.itemName),
      statuses: summary?.status ?? null,
      productType: text(summary?.productType),
      conditionType: text(summary?.conditionType),
      listingCreatedAt: optionalDate(summary?.createdDate, `Listing ${sku} createdDate`),
      listingUpdatedAt: optionalDate(summary?.lastUpdatedDate, `Listing ${sku} lastUpdatedDate`),
      lastSeenAt: seenAt,
    };
    await db
      .insert(listingItems)
      .values({ sellerAccountId, marketplaceId, sku, ...fields })
      .onConflictDoUpdate({
        target: [listingItems.sellerAccountId, listingItems.marketplaceId, listingItems.sku],
        set: { ...fields, updatedAt: new Date() },
      });
  }
  return items.length;
}

/**
 * Stores one getCatalogItem result. `itemName` stays null unless Amazon returned a title; the
 * status (and, for errors, the HTTP status or error type) says why.
 */
export async function saveCatalogItem(
  db: Database,
  input: {
    marketplaceId: string;
    asin: string;
    itemName: string | null;
    fetchStatus: CatalogFetchStatus;
    fetchError?: string | null;
    fetchedAt: Date;
  },
): Promise<void> {
  const fields = {
    itemName: text(input.itemName),
    fetchStatus: input.fetchStatus,
    fetchError: input.fetchError ?? null,
    fetchedAt: input.fetchedAt,
  };
  await db
    .insert(catalogItems)
    .values({ marketplaceId: input.marketplaceId, asin: input.asin, ...fields })
    .onConflictDoUpdate({
      target: [catalogItems.marketplaceId, catalogItems.asin],
      set: { ...fields, updatedAt: new Date() },
    });
}

/**
 * ASINs from the account's listings, Orders API items and Finances ProductContext whose title is
 * not stored yet (no catalog row, or a row without a title). Titles already stored are skipped.
 */
export async function listAsinsMissingCatalog(
  db: Database,
  sellerAccountId: string,
  marketplaceId: string,
): Promise<string[]> {
  const [listed, ordered, financed] = await Promise.all([
    db
      .selectDistinct({ asin: listingItems.asin })
      .from(listingItems)
      .where(
        and(
          eq(listingItems.sellerAccountId, sellerAccountId),
          eq(listingItems.marketplaceId, marketplaceId),
          isNotNull(listingItems.asin),
        ),
      ),
    db
      .selectDistinct({ asin: orderItems.asin })
      .from(orderItems)
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .where(
        and(
          eq(orderItems.sellerAccountId, sellerAccountId),
          eq(orders.marketplaceId, marketplaceId),
          isNotNull(orderItems.asin),
        ),
      ),
    db
      .selectDistinct({ asin: finBreakdownLines.asin })
      .from(finBreakdownLines)
      .where(
        and(
          eq(finBreakdownLines.sellerAccountId, sellerAccountId),
          isNotNull(finBreakdownLines.asin),
        ),
      ),
  ]);
  const asins = new Set<string>();
  for (const row of [...listed, ...ordered, ...financed]) if (row.asin) asins.add(row.asin);
  if (asins.size === 0) return [];
  const present = await db
    .select({ asin: catalogItems.asin })
    .from(catalogItems)
    .where(and(eq(catalogItems.marketplaceId, marketplaceId), isNotNull(catalogItems.itemName)));
  for (const row of present) asins.delete(row.asin);
  return [...asins].sort();
}
