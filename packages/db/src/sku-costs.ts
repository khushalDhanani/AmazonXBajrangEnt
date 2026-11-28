import { and, asc, desc, eq } from "drizzle-orm";
import type { Database } from "./db.ts";
import type { GstMode } from "./finance-summary.ts";
import { orderItems, sellerAccounts, skuCosts } from "./schema.ts";

export interface SkuCostCatalogRow {
  sellerAccountId: string;
  sellerAccountName: string;
  sku: string;
  asin: string | null;
  title: string | null;
  cogsMinor: bigint | null;
  packagingMinor: bigint | null;
  gstRateBp: number | null;
  gstMode: string | null;
  currency: string;
  updatedAt: Date | null;
}

export interface UpsertSkuCostInput {
  sellerAccountId?: string;
  sku: string;
  cogsMinor: bigint | null;
  packagingMinor: bigint | null;
  /** GST in basis points (1800 = 18%). Undefined keeps the saved value; null clears it. */
  gstRateBp?: number | null;
  /** Undefined keeps the saved value; null clears it. */
  gstMode?: GstMode | null;
  currency?: string;
}

const SUPPORTED_COST_CURRENCIES = new Set(["INR"]);

/**
 * Lists every SKU seen in synced orders or stored in `sku_costs`, paired with any saved COGS and
 * packaging costs. Null means "not entered", which is distinct from zero.
 */
export async function listSkuCostsCatalog(db: Database): Promise<{
  accounts: { id: string; name: string }[];
  rows: SkuCostCatalogRow[];
}> {
  const accounts = await db
    .select({ id: sellerAccounts.id, name: sellerAccounts.name })
    .from(sellerAccounts)
    .orderBy(asc(sellerAccounts.createdAt));

  const accountNames = new Map(accounts.map((a) => [a.id, a.name]));

  const [itemRows, costRows] = await Promise.all([
    db
      .select({
        sellerAccountId: orderItems.sellerAccountId,
        sku: orderItems.sku,
        asin: orderItems.asin,
        title: orderItems.title,
      })
      .from(orderItems)
      .orderBy(desc(orderItems.updatedAt)),
    db.select().from(skuCosts).orderBy(asc(skuCosts.sku)),
  ]);

  const merged = new Map<string, SkuCostCatalogRow>();
  const keyFor = (sellerAccountId: string, sku: string) => `${sellerAccountId}\0${sku}`;

  for (const item of itemRows) {
    const sku = item.sku?.trim();
    if (!sku) continue;
    const key = keyFor(item.sellerAccountId, sku);
    if (merged.has(key)) continue;
    merged.set(key, {
      sellerAccountId: item.sellerAccountId,
      sellerAccountName: accountNames.get(item.sellerAccountId) ?? "Seller account",
      sku,
      asin: item.asin ?? null,
      title: item.title ?? null,
      cogsMinor: null,
      packagingMinor: null,
      gstRateBp: null,
      gstMode: null,
      currency: "INR",
      updatedAt: null,
    });
  }

  for (const cost of costRows) {
    const key = keyFor(cost.sellerAccountId, cost.sku);
    const existing = merged.get(key);
    merged.set(key, {
      sellerAccountId: cost.sellerAccountId,
      sellerAccountName: accountNames.get(cost.sellerAccountId) ?? "Seller account",
      sku: cost.sku,
      asin: existing?.asin ?? null,
      title: existing?.title ?? null,
      cogsMinor: cost.cogsMinor,
      packagingMinor: cost.packagingMinor,
      gstRateBp: cost.gstRateBp,
      gstMode: cost.gstMode,
      currency: cost.currency,
      updatedAt: cost.updatedAt,
    });
  }

  const rows = [...merged.values()].sort(
    (a, b) => a.sku.localeCompare(b.sku) || a.sellerAccountName.localeCompare(b.sellerAccountName),
  );
  return { accounts, rows };
}

/**
 * Validates and upserts the seller's COGS and packaging cost for a SKU.
 */
export async function upsertSkuCost(
  db: Database,
  input: UpsertSkuCostInput,
): Promise<typeof skuCosts.$inferSelect> {
  const sku = input.sku.trim();
  if (!sku) {
    throw new Error("SKU must not be empty");
  }
  if (input.cogsMinor !== null && input.cogsMinor < 0n) {
    throw new Error("COGS must be zero or positive");
  }
  if (input.packagingMinor !== null && input.packagingMinor < 0n) {
    throw new Error("Packaging cost must be zero or positive");
  }
  if (
    input.gstRateBp !== undefined &&
    input.gstRateBp !== null &&
    (!Number.isInteger(input.gstRateBp) || input.gstRateBp < 0 || input.gstRateBp > 10000)
  ) {
    throw new Error("GST % must be between 0 and 100");
  }
  if (
    input.gstMode !== undefined &&
    input.gstMode !== null &&
    input.gstMode !== "inclusive" &&
    input.gstMode !== "exclusive"
  ) {
    throw new Error("GST mode must be inclusive or exclusive");
  }
  const gstFields = {
    ...(input.gstRateBp !== undefined ? { gstRateBp: input.gstRateBp } : {}),
    ...(input.gstMode !== undefined ? { gstMode: input.gstMode } : {}),
  };

  const currency = (input.currency ?? "INR").trim().toUpperCase();
  if (!SUPPORTED_COST_CURRENCIES.has(currency)) {
    throw new Error(`Unsupported currency: ${currency}`);
  }

  let sellerAccountId = input.sellerAccountId?.trim();
  if (sellerAccountId) {
    const [account] = await db
      .select({ id: sellerAccounts.id })
      .from(sellerAccounts)
      .where(eq(sellerAccounts.id, sellerAccountId))
      .limit(1);
    if (!account) {
      throw new Error("Seller account not found");
    }
  } else {
    const [first] = await db
      .select({ id: sellerAccounts.id })
      .from(sellerAccounts)
      .orderBy(asc(sellerAccounts.createdAt))
      .limit(1);
    if (!first) {
      throw new Error("No seller account exists yet");
    }
    sellerAccountId = first.id;
  }

  const now = new Date();
  const [saved] = await db
    .insert(skuCosts)
    .values({
      sellerAccountId,
      sku,
      cogsMinor: input.cogsMinor,
      packagingMinor: input.packagingMinor,
      ...gstFields,
      currency,
    })
    .onConflictDoUpdate({
      target: [skuCosts.sellerAccountId, skuCosts.sku],
      set: {
        cogsMinor: input.cogsMinor,
        packagingMinor: input.packagingMinor,
        ...gstFields,
        currency,
        updatedAt: now,
      },
    })
    .returning();

  if (!saved) {
    throw new Error(`Failed to save cost for SKU ${sku}`);
  }
  return saved;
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
