import { IST_OFFSET_MS, istDayStart } from "@amazonxbaj/shared";
import { and, asc, desc, eq, isNotNull } from "drizzle-orm";
import type { Database } from "./db.ts";
import { costVersionsAt, type GstMode } from "./finance-summary.ts";
import {
  catalogItems,
  finBreakdownLines,
  listingItems,
  orderItems,
  sellerAccounts,
  skuCostVersions,
  skuCosts,
  syncState,
} from "./schema.ts";

/** Listing state from the latest successful listings sync (Listings Items API). */
export interface SkuListing {
  asin: string | null;
  /** summaries[].status exactly as returned (BUYABLE / DISCOVERABLE; may be empty). */
  statuses: string[] | null;
  /** False when the SKU was not returned by the latest successful listings sync. */
  inLatestResults: boolean;
  lastSeenAt: Date;
}

export interface SkuCatalogRow {
  sellerAccountId: string;
  sku: string;
  listing: SkuListing | null;
  inOrders: boolean;
  inFinances: boolean;
  /** The ASIN when every Amazon source that returned one agrees; null otherwise. */
  asin: string | null;
  /** Every distinct ASIN Amazon returned for this SKU (listing, Orders, Finances). */
  asins: string[];
  /** Catalog Items API summaries[].itemName for `asin`; null when not available. */
  title: string | null;
  /** Why `title` is null; null when a title is shown. */
  titleReason: string | null;
  /** Integrity flags to show in red; empty when nothing is wrong. */
  flags: string[];
  cogsMinor: bigint | null;
  packagingMinor: bigint | null;
  gstRateBp: number | null;
  gstMode: string | null;
  updatedAt: Date | null;
}

export interface ListingsSyncInfo {
  sellerAccountId: string;
  sellerAccountName: string;
  /** Start of the latest successful listings sync; null when it never succeeded. */
  syncedFrom: Date | null;
  lastSuccessAt: Date | null;
  lastError: string | null;
}

/**
 * Every SKU from the latest listings sync, Orders API items and Finances ProductContext, plus any
 * SKU that only has a saved cost record. The worker stores listings, catalog titles and orders
 * for the configured MARKETPLACE_ID only, so no marketplace filter is applied here. Amazon values
 * that were not returned stay null (shown as "Not available"); seller inputs that were not
 * entered stay null.
 */
export async function listSkuCatalog(
  db: Database,
  sellerAccountId?: string,
): Promise<{ syncs: ListingsSyncInfo[]; rows: SkuCatalogRow[] }> {
  const accountsQuery = db
    .select({
      id: sellerAccounts.id,
      name: sellerAccounts.name,
      cursorTime: syncState.cursorTime,
      lastSuccessAt: syncState.lastSuccessAt,
      lastError: syncState.lastError,
    })
    .from(sellerAccounts)
    .leftJoin(
      syncState,
      and(eq(syncState.sellerAccountId, sellerAccounts.id), eq(syncState.stream, "listings")),
    );
  const [accounts, listings, ordered, financed, costs, catalog] = await Promise.all([
    (sellerAccountId
      ? accountsQuery.where(eq(sellerAccounts.id, sellerAccountId))
      : accountsQuery
    ).orderBy(asc(sellerAccounts.createdAt)),
    sellerAccountId
      ? db.select().from(listingItems).where(eq(listingItems.sellerAccountId, sellerAccountId))
      : db.select().from(listingItems),
    db
      .selectDistinct({
        sellerAccountId: orderItems.sellerAccountId,
        sku: orderItems.sku,
        asin: orderItems.asin,
      })
      .from(orderItems)
      .where(
        sellerAccountId
          ? and(eq(orderItems.sellerAccountId, sellerAccountId), isNotNull(orderItems.sku))
          : isNotNull(orderItems.sku),
      ),
    db
      .selectDistinct({
        sellerAccountId: finBreakdownLines.sellerAccountId,
        sku: finBreakdownLines.sku,
        asin: finBreakdownLines.asin,
      })
      .from(finBreakdownLines)
      .where(
        sellerAccountId
          ? and(
              eq(finBreakdownLines.sellerAccountId, sellerAccountId),
              isNotNull(finBreakdownLines.sku),
            )
          : isNotNull(finBreakdownLines.sku),
      ),
    sellerAccountId
      ? db.select().from(skuCosts).where(eq(skuCosts.sellerAccountId, sellerAccountId))
      : db.select().from(skuCosts),
    db.select().from(catalogItems),
  ]);

  const syncedFrom = new Map(
    accounts.map((a) => [a.id, a.lastSuccessAt !== null ? a.cursorTime : null]),
  );
  const titles = new Map(catalog.map((c) => [c.asin, c]));
  const rows = new Map<string, SkuCatalogRow>();
  const rowFor = (sellerAccountId: string, sku: string): SkuCatalogRow => {
    const key = `${sellerAccountId}\0${sku}`;
    let row = rows.get(key);
    if (!row) {
      row = {
        sellerAccountId,
        sku,
        listing: null,
        inOrders: false,
        inFinances: false,
        asin: null,
        asins: [],
        title: null,
        titleReason: null,
        flags: [],
        cogsMinor: null,
        packagingMinor: null,
        gstRateBp: null,
        gstMode: null,
        updatedAt: null,
      };
      rows.set(key, row);
    }
    return row;
  };
  const addAsin = (row: SkuCatalogRow, asin: string | null) => {
    if (asin && !row.asins.includes(asin)) row.asins.push(asin);
  };

  for (const listing of listings) {
    const row = rowFor(listing.sellerAccountId, listing.sku);
    const from = syncedFrom.get(listing.sellerAccountId) ?? null;
    row.listing = {
      asin: listing.asin,
      statuses: listing.statuses,
      inLatestResults: from !== null && listing.lastSeenAt >= from,
      lastSeenAt: listing.lastSeenAt,
    };
    addAsin(row, listing.asin);
  }
  for (const item of ordered) {
    if (!item.sku) continue;
    const row = rowFor(item.sellerAccountId, item.sku);
    row.inOrders = true;
    addAsin(row, item.asin);
  }
  for (const line of financed) {
    if (!line.sku) continue;
    const row = rowFor(line.sellerAccountId, line.sku);
    row.inFinances = true;
    addAsin(row, line.asin);
  }
  for (const cost of costs) {
    const row = rowFor(cost.sellerAccountId, cost.sku);
    row.cogsMinor = cost.cogsMinor;
    row.packagingMinor = cost.packagingMinor;
    row.gstRateBp = cost.gstRateBp;
    row.gstMode = cost.gstMode;
    row.updatedAt = cost.updatedAt;
  }

  for (const row of rows.values()) {
    const synced = syncedFrom.get(row.sellerAccountId) ?? null;
    row.asin = row.asins.length === 1 ? (row.asins[0] ?? null) : null;
    const catalogRow = row.asin ? titles.get(row.asin) : undefined;
    row.title = catalogRow?.itemName ?? null;
    row.titleReason =
      row.title !== null
        ? null
        : row.asins.length === 0
          ? "No ASIN returned by Amazon for this SKU"
          : row.asins.length > 1
            ? "ASIN differs between Amazon sources"
            : !catalogRow
              ? "Not fetched yet (run catalog:sync)"
              : catalogRow.fetchStatus === "not_found"
                ? "Catalog Items API returned 404 for this ASIN"
                : catalogRow.fetchStatus === "error"
                  ? `Last catalog fetch failed (${catalogRow.fetchError ?? "unknown error"})`
                  : "Catalog Items API returned no itemName for this marketplace";
    if (row.asins.length > 1) {
      row.flags.push(`ASIN differs between Amazon sources: ${row.asins.join(", ")}`);
    }
    if (!row.listing && !row.inOrders && !row.inFinances) {
      row.flags.push("Not found in any Amazon data (cost record only)");
    } else if (synced === null) {
      row.flags.push("Listings not synced yet");
    } else if (!row.listing?.inLatestResults) {
      row.flags.push("Not in latest listing results");
    }
  }

  return {
    syncs: accounts.map((a) => ({
      sellerAccountId: a.id,
      sellerAccountName: a.name,
      syncedFrom: syncedFrom.get(a.id) ?? null,
      lastSuccessAt: a.lastSuccessAt,
      lastError: a.lastError,
    })),
    rows: [...rows.values()].sort((a, b) => a.sku.localeCompare(b.sku)),
  };
}

export interface UpsertSkuCostInput {
  sellerAccountId?: string;
  sku: string;
  /** Undefined keeps the saved value; null clears it. */
  cogsMinor?: bigint | null;
  /** Undefined keeps the saved value; null clears it. */
  packagingMinor?: bigint | null;
  /** GST in basis points (1800 = 18%). Undefined keeps the saved value; null clears it. */
  gstRateBp?: number | null;
  /** Undefined keeps the saved value; null clears it. */
  gstMode?: GstMode | null;
  currency?: string;
  /**
   * When the price starts; absent = now. A past date adds a version from that day: fields left out
   * come from the version in force then, and later versions still win after their own dates.
   */
  effectiveFrom?: Date;
}

/** A SKU cost save was rejected because of its input (not a server failure). */
export class SkuCostInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SkuCostInputError";
  }
}

const SUPPORTED_COST_CURRENCIES = new Set(["INR"]);

/**
 * Validates and upserts the seller's COGS and packaging cost for a SKU, and records the saved
 * values as a new cost version effective from now (in the same transaction).
 */
export async function upsertSkuCost(
  db: Pick<Database, "select" | "selectDistinct" | "insert" | "transaction">,
  input: UpsertSkuCostInput,
  /** requireAmazonSku rejects a SKU that no listing, Orders API item or Finances line has. */
  options: { requireAmazonSku?: boolean } = {},
): Promise<typeof skuCosts.$inferSelect> {
  const sku = input.sku.trim();
  if (!sku) {
    throw new SkuCostInputError("SKU must not be empty");
  }
  if (input.cogsMinor != null && input.cogsMinor < 0n) {
    throw new SkuCostInputError("COGS must be zero or positive");
  }
  if (input.packagingMinor != null && input.packagingMinor < 0n) {
    throw new SkuCostInputError("Packaging cost must be zero or positive");
  }
  if (
    input.gstRateBp !== undefined &&
    input.gstRateBp !== null &&
    (!Number.isInteger(input.gstRateBp) || input.gstRateBp < 0 || input.gstRateBp > 10000)
  ) {
    throw new SkuCostInputError("GST % must be between 0 and 100");
  }
  if (
    input.gstMode !== undefined &&
    input.gstMode !== null &&
    input.gstMode !== "inclusive" &&
    input.gstMode !== "exclusive"
  ) {
    throw new SkuCostInputError("GST mode must be inclusive or exclusive");
  }
  // Only fields that were given are written, so a partial save never clears other inputs.
  const fields = {
    ...(input.cogsMinor !== undefined ? { cogsMinor: input.cogsMinor } : {}),
    ...(input.packagingMinor !== undefined ? { packagingMinor: input.packagingMinor } : {}),
    ...(input.gstRateBp !== undefined ? { gstRateBp: input.gstRateBp } : {}),
    ...(input.gstMode !== undefined ? { gstMode: input.gstMode } : {}),
  };

  if (input.effectiveFrom !== undefined) {
    if (Number.isNaN(input.effectiveFrom.getTime())) {
      throw new SkuCostInputError("Effective date is not a valid date");
    }
    if (input.effectiveFrom.getTime() > Date.now()) {
      throw new SkuCostInputError("Effective date must be today or earlier");
    }
  }

  const currency = (input.currency ?? "INR").trim().toUpperCase();
  if (!SUPPORTED_COST_CURRENCIES.has(currency)) {
    throw new SkuCostInputError(`Unsupported currency: ${currency}`);
  }

  let sellerAccountId = input.sellerAccountId?.trim();
  if (sellerAccountId) {
    const [account] = await db
      .select({ id: sellerAccounts.id })
      .from(sellerAccounts)
      .where(eq(sellerAccounts.id, sellerAccountId))
      .limit(1);
    if (!account) {
      throw new SkuCostInputError("Seller account not found");
    }
  } else {
    const [first] = await db
      .select({ id: sellerAccounts.id })
      .from(sellerAccounts)
      .orderBy(asc(sellerAccounts.createdAt))
      .limit(1);
    if (!first) {
      throw new SkuCostInputError("No seller account exists yet");
    }
    sellerAccountId = first.id;
  }
  if (options.requireAmazonSku && !(await listKnownSkus(db, sellerAccountId)).has(sku)) {
    throw new SkuCostInputError(`SKU not found in Amazon data: ${sku}`);
  }

  const accountId = sellerAccountId;
  // A date of today (IST) means "from now": its 00:00 start would lose to a version saved earlier today.
  const todayStart = istDayStart(new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10));
  const effectiveFrom =
    input.effectiveFrom && input.effectiveFrom < todayStart ? input.effectiveFrom : undefined;
  if (effectiveFrom !== undefined) {
    return db.transaction(async (tx) => {
      const versions = await tx
        .select()
        .from(skuCostVersions)
        .where(and(eq(skuCostVersions.sellerAccountId, accountId), eq(skuCostVersions.sku, sku)))
        .orderBy(asc(skuCostVersions.effectiveFrom), asc(skuCostVersions.createdAt));
      const base = costVersionsAt(versions, effectiveFrom).get(sku);
      const values = {
        cogsMinor: base?.cogsMinor ?? null,
        packagingMinor: base?.packagingMinor ?? null,
        gstRateBp: base?.gstRateBp ?? null,
        gstMode: base?.gstMode ?? null,
        ...fields,
        currency,
      };
      await tx
        .insert(skuCostVersions)
        .values({ sellerAccountId: accountId, sku, ...values, effectiveFrom });
      // A later version is still in force today, so the current row keeps its values.
      if (versions.some((v) => v.effectiveFrom.getTime() > effectiveFrom.getTime())) {
        const [current] = await tx
          .select()
          .from(skuCosts)
          .where(and(eq(skuCosts.sellerAccountId, accountId), eq(skuCosts.sku, sku)))
          .limit(1);
        if (current) return current;
      }
      const [saved] = await tx
        .insert(skuCosts)
        .values({ sellerAccountId: accountId, sku, ...values })
        .onConflictDoUpdate({
          target: [skuCosts.sellerAccountId, skuCosts.sku],
          set: { ...values, updatedAt: new Date() },
        })
        .returning();
      if (!saved) throw new Error(`Failed to save cost for SKU ${sku}`);
      return saved;
    });
  }
  return db.transaction(async (tx) => {
    const now = new Date();
    const [saved] = await tx
      .insert(skuCosts)
      .values({
        sellerAccountId: accountId,
        sku,
        ...fields,
        currency,
      })
      .onConflictDoUpdate({
        target: [skuCosts.sellerAccountId, skuCosts.sku],
        set: {
          ...fields,
          currency,
          updatedAt: now,
        },
      })
      .returning();

    if (!saved) {
      throw new Error(`Failed to save cost for SKU ${sku}`);
    }
    // Orders bought from now on use these values; earlier orders keep the version they had.
    await tx.insert(skuCostVersions).values({
      sellerAccountId: accountId,
      sku,
      cogsMinor: saved.cogsMinor,
      packagingMinor: saved.packagingMinor,
      gstRateBp: saved.gstRateBp,
      gstMode: saved.gstMode,
      currency: saved.currency,
      effectiveFrom: now,
    });
    return saved;
  });
}

/** SKUs Amazon returned for an account: listings, Orders API items and Finances ProductContext. */
async function listKnownSkus(db: Pick<Database, "selectDistinct">, sellerAccountId: string) {
  const [listed, ordered, financed] = await Promise.all([
    db
      .selectDistinct({ sku: listingItems.sku })
      .from(listingItems)
      .where(eq(listingItems.sellerAccountId, sellerAccountId)),
    db
      .selectDistinct({ sku: orderItems.sku })
      .from(orderItems)
      .where(eq(orderItems.sellerAccountId, sellerAccountId)),
    db
      .selectDistinct({ sku: finBreakdownLines.sku })
      .from(finBreakdownLines)
      .where(eq(finBreakdownLines.sellerAccountId, sellerAccountId)),
  ]);
  return new Set(
    [...listed, ...ordered, ...financed].map((r) => r.sku).filter((s): s is string => !!s),
  );
}

/**
 * Saves several SKUs' inputs in one transaction (bulk edit and CSV import). Undefined fields are
 * left unchanged. Every SKU must be one Amazon returned for the account; otherwise nothing is
 * saved and the error lists the unknown SKUs.
 */
export async function bulkUpsertSkuCosts(
  db: Database,
  sellerAccountId: string,
  rows: readonly Omit<UpsertSkuCostInput, "sellerAccountId">[],
): Promise<number> {
  if (rows.length === 0) throw new SkuCostInputError("No rows to save");
  const skus = rows.map((row) => row.sku.trim());
  const duplicates = [...new Set(skus.filter((sku, i) => skus.indexOf(sku) !== i))];
  if (duplicates.length > 0) {
    throw new SkuCostInputError(`Duplicate SKUs in one save: ${duplicates.join(", ")}`);
  }
  await db.transaction(async (tx) => {
    const known = await listKnownSkus(tx, sellerAccountId);
    const unknown = skus.filter((sku) => !known.has(sku));
    if (unknown.length > 0) {
      throw new SkuCostInputError(`SKUs not found in Amazon data: ${unknown.join(", ")}`);
    }
    for (const row of rows) {
      await upsertSkuCost(tx, { ...row, sellerAccountId });
    }
  });
  return rows.length;
}

/** Looks up saved SKU costs for one seller account, keyed by trimmed SKU. */
export async function getSkuCostMapForAccount(
  db: Database,
  sellerAccountId: string,
): Promise<Map<string, typeof skuCosts.$inferSelect>> {
  const rows = await db
    .select()
    .from(skuCosts)
    .where(and(eq(skuCosts.sellerAccountId, sellerAccountId)));
  return new Map(rows.map((row) => [row.sku, row]));
}

/**
 * Lists all effective-dated cost versions for a SKU, newest first (`effectiveFrom` DESC, then
 * `createdAt` DESC), so the UI can show historical changes without modifying them.
 */
export async function listSkuCostVersions(
  db: Pick<Database, "select">,
  sellerAccountId: string,
  sku: string,
): Promise<(typeof skuCostVersions.$inferSelect)[]> {
  return db
    .select()
    .from(skuCostVersions)
    .where(and(eq(skuCostVersions.sellerAccountId, sellerAccountId), eq(skuCostVersions.sku, sku)))
    .orderBy(desc(skuCostVersions.effectiveFrom), desc(skuCostVersions.createdAt));
}
