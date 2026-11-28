import type { Database } from "@amazonxbaj/db";

/**
 * Resolves the SP-API marketplace ID for a seller account, preferring an explicitly loaded
 * `seller_accounts.marketplace_id`, then reading it from the database, and finally falling back
 * to an optional default when the account row is absent in tests.
 */
export async function resolveAccountMarketplaceId(
  db: Database,
  accountId: string,
  explicitMarketplaceId?: string,
  fallbackMarketplaceId?: string,
): Promise<string> {
  const explicit = explicitMarketplaceId?.trim();
  if (explicit) {
    return explicit;
  }

  const account = await db.query.sellerAccounts.findFirst({
    columns: { marketplaceId: true },
    where: (t, { eq }) => eq(t.id, accountId),
  });
  const stored = account?.marketplaceId.trim();
  if (stored) {
    return stored;
  }

  const fallback = fallbackMarketplaceId?.trim();
  if (fallback) {
    return fallback;
  }

  throw new Error(`Seller account ${accountId} is missing marketplaceId`);
}
