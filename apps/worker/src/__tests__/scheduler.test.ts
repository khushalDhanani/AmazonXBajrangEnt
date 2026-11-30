import { ensureSellerAccount } from "@amazonxbaj/db";
import { createTestDatabase, type TestDatabase } from "@amazonxbaj/db/testing";
import { ORDER_FIXTURES } from "@amazonxbaj/shared/testing";
import { createSpApiLogger } from "@amazonxbaj/spapi";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createShutdownHandler, startScheduler } from "../scheduler.js";
import { syncAllAccountsOrders, type OrdersClient } from "../sync/orders-sync.js";

const silentLogger = createSpApiLogger({ level: "silent" });

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("startScheduler", () => {
  it("runs once at start, then every interval after the previous run finishes, never overlapping", async () => {
    vi.useFakeTimers();
    const gates: ReturnType<typeof deferred>[] = [];
    let active = 0;
    let maxActive = 0;
    const run = vi.fn(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      const gate = deferred();
      gates.push(gate);
      await gate.promise;
      active -= 1;
    });

    const scheduler = startScheduler({ intervalMs: 1000, run, logger: silentLogger });
    expect(run).toHaveBeenCalledTimes(1);

    // Interval elapses while run 1 is still in progress: no overlapping run starts.
    await vi.advanceTimersByTimeAsync(5000);
    expect(run).toHaveBeenCalledTimes(1);

    gates[0]?.resolve();
    await vi.advanceTimersByTimeAsync(999);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(2);

    const stopped = scheduler.stop();
    gates[1]?.resolve();
    await stopped;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(run).toHaveBeenCalledTimes(2);
    expect(maxActive).toBe(1);
  });

  it("with runImmediately false, waits one full interval before the first run", async () => {
    vi.useFakeTimers();
    const run = vi.fn(async () => undefined);
    const scheduler = startScheduler({
      intervalMs: 1000,
      run,
      logger: silentLogger,
      runImmediately: false,
    });
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(999);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(run).toHaveBeenCalledTimes(2);

    // Stopping before the first run means it never runs.
    const idle = vi.fn(async () => undefined);
    const stopped = startScheduler({
      intervalMs: 1000,
      run: idle,
      logger: silentLogger,
      runImmediately: false,
    });
    await stopped.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(idle).not.toHaveBeenCalled();
    await scheduler.stop();
  });

  it("keeps scheduling after a run throws", async () => {
    vi.useFakeTimers();
    const run = vi.fn().mockRejectedValueOnce(new Error("boom")).mockResolvedValue(undefined);
    const scheduler = startScheduler({ intervalMs: 1000, run, logger: silentLogger });
    await vi.advanceTimersByTimeAsync(1000);
    expect(run).toHaveBeenCalledTimes(2);
    await scheduler.stop();
  });
});

describe("SIGTERM handling", () => {
  let testDb: TestDatabase | null = null;

  afterEach(async () => {
    await testDb?.drop();
    testDb = null;
  });

  it("finishes the current page, releases the lease, does not move the cursor and exits 0", async (ctx) => {
    try {
      testDb = await createTestDatabase();
    } catch (error: unknown) {
      return ctx.skip(
        `PostgreSQL unreachable (${error instanceof Error ? error.message : String(error)})`,
      );
    }
    const { db, pool } = testDb;
    const account = await ensureSellerAccount(db, "My store");

    let sigterm: () => void = () => undefined;
    let pagesRequested = 0;
    const twoPageClient: OrdersClient = {
      async *searchAllOrderPages() {
        pagesRequested += 1;
        // SIGTERM arrives while page 1 is being processed.
        sigterm();
        yield {
          invalidOrders: [],
          orders: ORDER_FIXTURES.slice(0, 3),
          pagination: { nextToken: "page-2" },
        };
        pagesRequested += 1;
        yield { invalidOrders: [], orders: ORDER_FIXTURES.slice(3, 6) };
      },
    };

    const runSpy = vi.fn((signal: AbortSignal) =>
      syncAllAccountsOrders({
        db,
        createClient: () => twoPageClient,
        logger: silentLogger,
        marketplaceId: "A21TJRUUN4KGV",
        backfillDays: 30,
        overlapMinutes: 5,
        signal,
      }).then(() => undefined),
    );
    const scheduler = startScheduler({ intervalMs: 60_000, run: runSpy, logger: silentLogger });

    const exitCodes: number[] = [];
    const cleanup = vi.fn(async () => undefined);
    const shutdown = createShutdownHandler({
      scheduler,
      cleanup,
      exit: (code) => exitCodes.push(code),
      logger: silentLogger,
    });
    let shutdownDone: Promise<void> = Promise.resolve();
    sigterm = () => {
      shutdownDone = shutdown("SIGTERM");
    };

    await vi.waitFor(() => expect(exitCodes).toEqual([0]), { timeout: 10_000 });
    await shutdownDone;

    expect(pagesRequested).toBe(1);
    expect(runSpy).toHaveBeenCalledTimes(1);
    expect(cleanup).toHaveBeenCalledTimes(1);

    const saved = await pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM orders WHERE seller_account_id = $1",
      [account.id],
    );
    expect(saved.rows[0]?.n).toBe(3);

    const state = await pool.query<{ lease_until: Date | null; cursor_time: Date | null }>(
      "SELECT lease_until, cursor_time FROM sync_state WHERE seller_account_id = $1",
      [account.id],
    );
    expect(state.rows[0]).toEqual({ lease_until: null, cursor_time: null });
  });

  it("forces exit(1) when graceful shutdown takes longer than 30 seconds", async () => {
    vi.useFakeTimers();
    const neverFinishes = new Promise<void>(() => undefined);
    const scheduler = startScheduler({
      intervalMs: 60_000,
      run: () => neverFinishes,
      logger: silentLogger,
    });
    const exitCodes: number[] = [];
    const shutdown = createShutdownHandler({
      scheduler,
      cleanup: async () => undefined,
      exit: (code) => exitCodes.push(code),
      logger: silentLogger,
    });

    void shutdown("SIGTERM");
    void shutdown("SIGTERM");
    await vi.advanceTimersByTimeAsync(29_999);
    expect(exitCodes).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(exitCodes).toEqual([1]);
  });
});
