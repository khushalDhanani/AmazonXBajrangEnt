import { createWorkerRuntime } from "./runtime.js";

/** Manual only: fetches missing Catalog Items titles for known ASINs. Never scheduled. */
async function main(): Promise<number> {
  const runtime = createWorkerRuntime();
  try {
    await runtime.assertSchemaUpToDate();
    const results = await runtime.runCatalogSync();
    const failed = results.filter((r) => r.failures > 0 || r.aborted);
    runtime.logger.info(
      {
        accounts: results.length,
        fetched: results.reduce((n, r) => n + r.fetched, 0),
        notFound: results.reduce((n, r) => n + r.notFound, 0),
        failures: results.reduce((n, r) => n + r.failures, 0),
      },
      "Catalog sync:once complete",
    );
    return failed.length > 0 ? 1 : 0;
  } finally {
    await runtime.close();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    console.error(`catalog:sync failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
