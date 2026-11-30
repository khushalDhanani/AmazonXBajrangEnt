/**
 * Runs the returns report ingestion once for every seller account, then exits (for cron or a
 * container schedule). Each report type goes from its high-water mark minus the overlap to now.
 *
 *   pnpm --filter @amazonxbaj/worker returns:sync [--dry-run]
 */
import { parseArgs } from "node:util";
import { createWorkerRuntime } from "./runtime.js";

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: { "dry-run": { type: "boolean", default: false } },
    strict: true,
  });
  const runtime = createWorkerRuntime();
  try {
    await runtime.assertSchemaUpToDate();
    const results = await runtime.runReturnsSync(undefined, { dryRun: values["dry-run"] });
    const problems = results.flatMap((r) => r.reportTypes).filter((t) => t.outcome !== "ok");
    runtime.logger.info(
      { accounts: results.length, dryRun: values["dry-run"], notOk: problems.length },
      "returns:sync complete",
    );
    return problems.length > 0 ? 1 : 0;
  } finally {
    await runtime.close();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    console.error(`returns:sync failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
