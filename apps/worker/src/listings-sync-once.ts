import { createWorkerRuntime } from "./runtime.js";

async function main(): Promise<number> {
  const runtime = createWorkerRuntime();
  try {
    await runtime.assertSchemaUpToDate();
    const results = await runtime.runListingsSync("manual");
    const failed = results.filter((r) => r.status !== "success");
    runtime.logger.info(
      { accounts: results.length, notSuccessful: failed.length },
      "Listings sync:once complete",
    );
    return failed.length > 0 ? 1 : 0;
  } finally {
    await runtime.close();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    console.error(
      `listings:sync failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  });
