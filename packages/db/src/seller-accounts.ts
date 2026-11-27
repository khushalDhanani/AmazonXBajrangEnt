import { eq } from "drizzle-orm";
import type { Database } from "./db.js";
import { sellerAccounts } from "./schema.js";

export interface SellerAccountRef {
  id: string;
  name: string;
}

/**
 * Returns the seller account with the given name, creating it if none exists.
 * seller_accounts has no unique constraint on name, so concurrent callers could both insert.
 */
export async function ensureSellerAccount(db: Database, name: string): Promise<SellerAccountRef> {
  const trimmed = name.trim();
  if (trimmed === "") {
    throw new Error("Seller account name must not be empty");
  }

  const [existing] = await db
    .select({ id: sellerAccounts.id, name: sellerAccounts.name })
    .from(sellerAccounts)
    .where(eq(sellerAccounts.name, trimmed))
    .orderBy(sellerAccounts.createdAt)
    .limit(1);
  if (existing) {
    return existing;
  }

  const [created] = await db
    .insert(sellerAccounts)
    .values({ name: trimmed })
    .returning({ id: sellerAccounts.id, name: sellerAccounts.name });
  if (!created) {
    throw new Error("Failed to create seller account");
  }
  return created;
}
