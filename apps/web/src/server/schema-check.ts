import { getMigrationStatus, PendingMigrationsError } from "@amazonxbaj/db";

const PRODUCTION_BUILD_PHASE = "phase-production-build";

interface Warn {
  warn(message: string): void;
}

/**
 * Server start-up check (called from src/instrumentation.ts). Refuses to start when the database is
 * reachable but missing migrations, because pages would then fail on missing tables.
 * An unreachable database only warns: pages show their error state until it is back.
 * Skipped during `next build`, which needs no database.
 */
export async function checkDatabaseSchema(
  connectionString: string | undefined,
  phase: string | undefined,
  log: Warn = console,
): Promise<void> {
  if (phase === PRODUCTION_BUILD_PHASE) return;
  if (!connectionString) {
    log.warn("DATABASE_URL is not set; database pages will show an error.");
    return;
  }
  let pending: string[];
  try {
    ({ pending } = await getMigrationStatus(connectionString));
  } catch (error: unknown) {
    log.warn(
      `Database not reachable at start-up (${error instanceof Error ? error.message : String(error)}); ` +
        "database pages will show an error until it is.",
    );
    return;
  }
  if (pending.length > 0) {
    throw new PendingMigrationsError(pending);
  }
}

/** Start-up entry point: exits the server process when the schema check fails. */
export async function refuseToStartIfSchemaBehind(): Promise<void> {
  try {
    await checkDatabaseSchema(process.env.DATABASE_URL, process.env.NEXT_PHASE);
  } catch (error: unknown) {
    // Refuse to start rather than serve pages that fail on missing tables.
    console.error(`Server not started: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
