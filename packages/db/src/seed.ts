import { createDb } from "./db.js";
import { ensureSellerAccount } from "./seller-accounts.js";

const DEFAULT_SELLER_NAME = "My store";

async function main(): Promise<void> {
  const name = process.env.SELLER_NAME?.trim() || DEFAULT_SELLER_NAME;
  const { db, pool } = createDb();
  try {
    const account = await ensureSellerAccount(db, name);
    console.log(`Seller account ready: "${account.name}" (${account.id})`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Seed failed: ${message}`);
  process.exit(1);
});
