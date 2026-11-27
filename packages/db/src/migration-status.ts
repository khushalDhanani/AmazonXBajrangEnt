import { Pool } from "pg";
import journal from "../drizzle/meta/_journal.json" with { type: "json" };

export interface MigrationStatus {
  /** Migration tags (file names without .sql) recorded as applied in the database. */
  applied: string[];
  /** Migration tags in packages/db/drizzle that the database has not applied yet. */
  pending: string[];
}

/** Thrown when code that needs the latest schema meets a database that is behind. */
export class PendingMigrationsError extends Error {
  readonly pending: string[];

  constructor(pending: string[]) {
    super(
      `${pending.length} database migration(s) pending: ${pending.join(", ")}. ` +
        "Run `pnpm db:migrate`, then start again.",
    );
    this.name = "PendingMigrationsError";
    this.pending = pending;
  }
}

/**
 * Compares the migrations in drizzle/meta/_journal.json with the ones Drizzle recorded in
 * drizzle.__drizzle_migrations (matched on the journal's `when` timestamp, which Drizzle stores
 * as `created_at`). Throws if the database cannot be reached.
 */
export async function getMigrationStatus(connectionString: string): Promise<MigrationStatus> {
  const pool = new Pool({ connectionString, connectionTimeoutMillis: 5000, max: 1 });
  try {
    const table = await pool.query<{ exists: boolean }>(
      "SELECT to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS exists",
    );
    const appliedAt = new Set<string>();
    if (table.rows[0]?.exists) {
      const rows = await pool.query<{ created_at: string }>(
        "SELECT created_at::text AS created_at FROM drizzle.__drizzle_migrations",
      );
      for (const row of rows.rows) appliedAt.add(row.created_at);
    }
    const applied: string[] = [];
    const pending: string[] = [];
    for (const entry of journal.entries) {
      (appliedAt.has(String(entry.when)) ? applied : pending).push(entry.tag);
    }
    return { applied, pending };
  } finally {
    await pool.end();
  }
}

/** Throws PendingMigrationsError when the database is missing any migration. */
export async function assertNoPendingMigrations(connectionString: string): Promise<void> {
  const { pending } = await getMigrationStatus(connectionString);
  if (pending.length > 0) {
    throw new PendingMigrationsError(pending);
  }
}
