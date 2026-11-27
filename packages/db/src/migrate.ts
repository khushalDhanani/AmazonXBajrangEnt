import path from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb } from "./db.ts";

export async function runMigrations(
  connectionString: string | undefined = process.env.DATABASE_URL,
): Promise<void> {
  const { db, pool } = createDb(connectionString);
  const migrationsFolder = path.resolve(import.meta.dirname, "../drizzle");

  try {
    await migrate(db, { migrationsFolder });
  } finally {
    await pool.end();
  }
}
