import { createWorkerRuntime } from "./runtime.js";
import { createShutdownHandler, startScheduler } from "./scheduler.js";

const runtime = createWorkerRuntime();

try {
  await runtime.assertSchemaUpToDate();
} catch (error: unknown) {
  runtime.logger.error(
    { error: error instanceof Error ? error.message : String(error) },
    "Worker not started: the database schema is not ready",
  );
  await runtime.close();
  process.exit(1);
}

const RETURNS_SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000;

const ordersScheduler = startScheduler({
  intervalMs: runtime.config.syncIntervalMinutes * 60 * 1000,
  run: async (signal) => {
    await runtime.runOrdersSync(signal);
  },
  logger: runtime.logger,
});

// Daily: returns reports are slow to generate and their rate limits are low.
const returnsScheduler = startScheduler({
  intervalMs: RETURNS_SYNC_INTERVAL_MS,
  run: async (signal) => {
    await runtime.runReturnsSync(signal);
  },
  logger: runtime.logger,
});

// Daily: Amazon's monthly summary of the account (listSummary), then its balances (listBalances).
const financeSummaryScheduler = startScheduler({
  intervalMs: RETURNS_SYNC_INTERVAL_MS,
  run: async () => {
    await runtime.runFinanceSummarySync();
    await runtime.runFinanceBalancesSync();
  },
  logger: runtime.logger,
});

const financesScheduler = startScheduler({
  intervalMs: runtime.config.financesSyncIntervalMinutes * 60 * 1000,
  run: async (signal) => {
    await runtime.runFinancesSync(signal);
  },
  logger: runtime.logger,
});

// Listings never call Amazon on start or reload unless asked: the 24h schedule runs only with
// SYNC_SCHEDULE_ENABLED=true, and its first run waits 24h unless LISTINGS_SYNC_ON_START=true.
// Run `pnpm --filter @amazonxbaj/worker listings:sync` for a manual sync.
const { listingsSyncOnStart } = runtime.config;
if (runtime.config.syncScheduleEnabled && runtime.listingsConfigProblem) {
  runtime.logger.error(
    { problem: runtime.listingsConfigProblem },
    "Listings sync schedule not started: SPAPI_SELLER_ID is not usable",
  );
}
const syncScheduleEnabled =
  runtime.config.syncScheduleEnabled && runtime.listingsConfigProblem === null;
const listingsScheduler = syncScheduleEnabled
  ? startScheduler({
      intervalMs: RETURNS_SYNC_INTERVAL_MS,
      run: async (signal) => {
        await runtime.runListingsSync("schedule", signal);
      },
      logger: runtime.logger,
      runImmediately: listingsSyncOnStart,
    })
  : null;
runtime.logger.info(
  {
    syncScheduleEnabled,
    listingsSyncOnStart,
    firstListingsSyncAt: syncScheduleEnabled
      ? new Date(Date.now() + (listingsSyncOnStart ? 0 : RETURNS_SYNC_INTERVAL_MS)).toISOString()
      : null,
  },
  syncScheduleEnabled
    ? "Listings sync schedule enabled (every 24h)"
    : "Listings sync schedule disabled: no automatic listings calls (run listings:sync manually)",
);

const shutdown = createShutdownHandler({
  scheduler: {
    stop: async () => {
      await Promise.all([
        ordersScheduler.stop(),
        returnsScheduler.stop(),
        financesScheduler.stop(),
        financeSummaryScheduler.stop(),
        listingsScheduler?.stop(),
      ]);
    },
  },
  cleanup: () => runtime.close(),
  exit: (code) => process.exit(code),
  logger: runtime.logger,
});

process.once("SIGTERM", (signal) => void shutdown(signal));
process.once("SIGINT", (signal) => void shutdown(signal));
