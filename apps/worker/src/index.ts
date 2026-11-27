import { createWorkerRuntime } from "./runtime.js";
import { createShutdownHandler, startScheduler } from "./scheduler.js";

const runtime = createWorkerRuntime();

const scheduler = startScheduler({
  intervalMs: runtime.config.syncIntervalMinutes * 60 * 1000,
  run: async (signal) => {
    await runtime.runOrdersSync(signal);
  },
  logger: runtime.logger,
});

const shutdown = createShutdownHandler({
  scheduler,
  cleanup: () => runtime.close(),
  exit: (code) => process.exit(code),
  logger: runtime.logger,
});

process.once("SIGTERM", (signal) => void shutdown(signal));
process.once("SIGINT", (signal) => void shutdown(signal));
