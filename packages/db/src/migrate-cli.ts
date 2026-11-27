import { runMigrations } from "./migrate.ts";

runMigrations()
  .then(() => {
    console.log("Database migrations applied successfully.");
  })
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Migration failed: ${message}`);
    process.exit(1);
  });
