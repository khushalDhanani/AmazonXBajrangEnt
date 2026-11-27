import { createDb, type Database } from "@amazonxbaj/db";

const globalForDb = globalThis as typeof globalThis & { amazonxbajDb?: Database };

/**
 * Returns one shared database client per server process, created on first use so that
 * `next build` does not need DATABASE_URL. Reused across dev hot reloads.
 */
export function getDb(): Database {
  globalForDb.amazonxbajDb ??= createDb().db;
  return globalForDb.amazonxbajDb;
}
