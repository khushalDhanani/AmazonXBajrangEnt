import type { WorkerLogger } from "./sync/orders-sync.js";

export const FORCE_EXIT_MS = 30_000;

export interface Scheduler {
  /** Stops scheduling, aborts the in-flight run's signal and waits for that run to finish. */
  stop(): Promise<void>;
}

export interface SchedulerOptions {
  intervalMs: number;
  run: (signal: AbortSignal) => Promise<void>;
  logger: WorkerLogger;
  /** False waits one interval before the first run (default true: run at start). */
  runImmediately?: boolean;
}

/**
 * Runs immediately (or after intervalMs when runImmediately is false), then again intervalMs
 * after each run completes, so runs never overlap.
 */
export function startScheduler({
  intervalMs,
  run,
  logger,
  runImmediately = true,
}: SchedulerOptions): Scheduler {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  let current: Promise<void> = Promise.resolve();

  const tick = (): void => {
    current = run(controller.signal)
      .catch((error: unknown) => {
        logger.error(
          { error: error instanceof Error ? error.message : String(error) },
          "Scheduled run failed",
        );
      })
      .then(() => {
        if (!controller.signal.aborted) {
          timer = setTimeout(tick, intervalMs);
        }
      });
  };

  if (runImmediately) {
    tick();
  } else {
    timer = setTimeout(tick, intervalMs);
  }

  return {
    async stop() {
      controller.abort();
      clearTimeout(timer);
      await current;
    },
  };
}

export interface ShutdownOptions {
  scheduler: Scheduler;
  cleanup: () => Promise<void>;
  exit: (code: number) => void;
  logger: WorkerLogger;
  forceExitMs?: number;
}

/**
 * Returns a signal handler that stops scheduling, lets the current page finish (leases are
 * released by the sync), runs cleanup and exits 0. Exits 1 if this takes longer than forceExitMs.
 */
export function createShutdownHandler({
  scheduler,
  cleanup,
  exit,
  logger,
  forceExitMs = FORCE_EXIT_MS,
}: ShutdownOptions): (signal: NodeJS.Signals) => Promise<void> {
  let shuttingDown = false;

  return async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "Worker shutting down");

    const forceTimer = setTimeout(() => {
      logger.error({ forceExitMs }, "Graceful shutdown timed out; forcing exit");
      exit(1);
    }, forceExitMs);
    forceTimer.unref();

    try {
      await scheduler.stop();
      await cleanup();
      clearTimeout(forceTimer);
      logger.info("Worker stopped");
      exit(0);
    } catch (error: unknown) {
      clearTimeout(forceTimer);
      logger.error(
        { error: error instanceof Error ? error.message : String(error) },
        "Worker shutdown failed",
      );
      exit(1);
    }
  };
}
