import { getMigrationStatus } from "./migration-status.ts";

/** `pnpm db:check`: exits 1 when the database is unreachable or missing migrations. */
async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL environment variable is required");
  }
  const { applied, pending } = await getMigrationStatus(connectionString);
  if (pending.length > 0) {
    console.error(
      `Database is behind the code: ${pending.length} migration(s) pending (${pending.join(", ")}).\n` +
        "Run `pnpm db:migrate`, then start again.",
    );
    process.exit(1);
  }
  console.log(`Database schema is up to date (${applied.length} migration(s) applied).`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Database check failed: ${message}`);
  process.exit(1);
});
