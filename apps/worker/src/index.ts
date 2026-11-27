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

const financesScheduler = startScheduler({
  intervalMs: runtime.config.financesSyncIntervalMinutes * 60 * 1000,
  run: async (signal) => {
    await runtime.runFinancesSync(signal);
  },
  logger: runtime.logger,
});

const shutdown = createShutdownHandler({
  scheduler: {
    stop: async () => {
      await Promise.all([
        ordersScheduler.stop(),
        returnsScheduler.stop(),
        financesScheduler.stop(),
      ]);
    },
  },
  cleanup: () => runtime.close(),
  exit: (code) => process.exit(code),
  logger: runtime.logger,
});

process.once("SIGTERM", (signal) => void shutdown(signal));
process.once("SIGINT", (signal) => void shutdown(signal));
