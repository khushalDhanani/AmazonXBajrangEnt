import path from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb } from "./db.js";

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

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isMain) {
  runMigrations()
    .then(() => {
      console.log("Database migrations applied successfully.");
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Migration failed: ${message}`);
      process.exit(1);
    });
}
