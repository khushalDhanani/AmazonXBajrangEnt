import { and, asc, eq, max } from "drizzle-orm";
import type { Database } from "./db.ts";
import { toMinorUnits } from "./money.ts";
import { finBalances } from "./schema.ts";

/** One listBalances balance at any depth, as `@amazonxbaj/spapi` returns it. */
export interface BalanceInput {
  partnerMetadata?: { accountType?: string | null; marketplaceId?: string | null } | null;
  balanceType?: string | null;
  amount?: { currencyAmount?: number | null; currencyCode?: string | null } | null;
  balances?: readonly BalanceInput[] | null;
  lastUpdatedTime?: string | null;
}

export interface SaveFinancialBalancesInput {
  marketplaceId: string;
  /** Asia/Kolkata day (YYYY-MM-DD); the day's stored balances are replaced. */
  snapshotDate: string;
  balances: readonly BalanceInput[];
  fetchedAt: Date;
}

export interface StoredFinancialBalance {
  marketplaceId: string;
  accountType: string;
  snapshotDate: string;
  path: string;
  balanceType: string;
  depth: number;
  amountMinor: bigint;
  currency: string;
  lastUpdatedTime: string | null;
  fetchedAt: Date;
}

type BalanceRow = Omit<StoredFinancialBalance, "marketplaceId" | "snapshotDate" | "fetchedAt">;

/**
 * Flattens the balance tree into rows whose path joins the balance types with "/". A sub-balance
 * keeps its parent's account type; one that names a different account type or marketplace is
 * rejected rather than filed under the wrong one.
 */
function flattenBalances(
  balances: readonly BalanceInput[] | null | undefined,
  marketplaceId: string,
  parent: { accountType: string; path: string; depth: number } | null,
  out: BalanceRow[],
): BalanceRow[] {
  for (const balance of balances ?? []) {
    const ownAccountType = balance.partnerMetadata?.accountType?.trim();
    const accountType = parent?.accountType ?? ownAccountType;
    if (!accountType) throw new Error("Balance has no account type");
    if (parent && ownAccountType && ownAccountType !== parent.accountType) {
      throw new Error(`Sub-balance account type ${ownAccountType}, expected ${parent.accountType}`);
    }
    const ownMarketplace = balance.partnerMetadata?.marketplaceId?.trim();
    if (ownMarketplace && ownMarketplace !== marketplaceId) {
      throw new Error(`Balance for marketplace ${ownMarketplace}, expected ${marketplaceId}`);
    }
    const balanceType = balance.balanceType?.trim();
    const parentPath = parent?.path ?? accountType;
    if (!balanceType) throw new Error(`Balance under "${parentPath}" has no type`);
    const path = parent ? `${parent.path}/${balanceType}` : balanceType;
    const code = balance.amount?.currencyCode?.trim();
    const value = balance.amount?.currencyAmount;
    if (!code || typeof value !== "number") {
      throw new Error(`${accountType} ${path}: amount or currency missing`);
    }
    const depth = parent ? parent.depth + 1 : 0;
    out.push({
      accountType,
      path,
      balanceType,
      depth,
      amountMinor: toMinorUnits(value, code),
      currency: code.toUpperCase(),
      lastUpdatedTime: balance.lastUpdatedTime ?? null,
    });
    flattenBalances(balance.balances, marketplaceId, { accountType, path, depth }, out);
  }
  return out;
}

/**
 * Replaces one day's stored balances for a seller and marketplace with Amazon's latest figures, in
 * one transaction. Amounts become integer paise; more than two decimals is rejected, never rounded.
 */
export async function saveFinancialBalances(
  db: Database,
  sellerAccountId: string,
  input: SaveFinancialBalancesInput,
): Promise<number> {
  const rows = flattenBalances(input.balances, input.marketplaceId, null, []);
  await db.transaction(async (tx) => {
    await tx
      .delete(finBalances)
      .where(
        and(
          eq(finBalances.sellerAccountId, sellerAccountId),
          eq(finBalances.marketplaceId, input.marketplaceId),
          eq(finBalances.snapshotDate, input.snapshotDate),
        ),
      );
    if (rows.length > 0) {
      await tx.insert(finBalances).values(
        rows.map((row) => ({
          sellerAccountId,
          marketplaceId: input.marketplaceId,
          snapshotDate: input.snapshotDate,
          fetchedAt: input.fetchedAt,
          ...row,
        })),
      );
    }
  });
  return rows.length;
}

/** The most recent day's stored balances for a seller, by account type and path; empty when none. */
export async function getLatestFinancialBalances(
  db: Database,
  sellerAccountId: string,
): Promise<StoredFinancialBalance[]> {
  const [latest] = await db
    .select({ snapshotDate: max(finBalances.snapshotDate) })
    .from(finBalances)
    .where(eq(finBalances.sellerAccountId, sellerAccountId));
  if (!latest?.snapshotDate) return [];
  return db
    .select({
      marketplaceId: finBalances.marketplaceId,
      accountType: finBalances.accountType,
      snapshotDate: finBalances.snapshotDate,
      path: finBalances.path,
      balanceType: finBalances.balanceType,
      depth: finBalances.depth,
      amountMinor: finBalances.amountMinor,
      currency: finBalances.currency,
      lastUpdatedTime: finBalances.lastUpdatedTime,
      fetchedAt: finBalances.fetchedAt,
    })
    .from(finBalances)
    .where(
      and(
        eq(finBalances.sellerAccountId, sellerAccountId),
        eq(finBalances.snapshotDate, latest.snapshotDate),
      ),
    )
    .orderBy(asc(finBalances.accountType), asc(finBalances.path));
}
