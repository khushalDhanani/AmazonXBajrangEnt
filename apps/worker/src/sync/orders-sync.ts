import {
  OrderValidationError,
  acquireLease,
  advanceSyncCursor,
  listUnresolvedOrderSyncFailures,
  markSyncFailure,
  markSyncSuccess,
  recordOrderSyncFailure,
  releaseLease,
  renewLease,
  resolveOrderSyncFailure,
  saveOrder,
  saveOrders,
  sellerAccounts,
  type Database,
  type OrderSyncFailureRecord,
} from "@amazonxbaj/db";
import { ORDERS_RAW_PAYLOAD_SOURCE, type Order } from "@amazonxbaj/shared";
import {
  orderSchema,
  SpApiAuthError,
  SpApiSchemaError,
  type InvalidOrderPayload,
  type createSpApiLogger,
  type OrdersIncludedData,
  type SearchOrdersParams,
  type SpApiClient,
} from "@amazonxbaj/spapi";
import { resolveAccountMarketplaceId } from "./account-marketplace.js";

export const ORDERS_STREAM = "orders";
/** Never add BUYER or RECIPIENT: the worker must not request buyer personal data. */
export const ORDERS_INCLUDED_DATA: readonly OrdersIncludedData[] = [
  "FULFILLMENT",
  "PACKAGES",
  "PROCEEDS",
];
export const ORDERS_LEASE_TTL_SECONDS = 10 * 60;
export const ORDERS_MAX_RESULTS_PER_PAGE = 100;
export const ORDERS_MAX_PAGES = 50;
export const ORDERS_SYNC_WINDOW_MS = 24 * 60 * 60 * 1000;
export const ORDERS_MIN_WINDOW_MS = 15 * 60 * 1000;
export const ORDERS_MAX_ORDER_FAILURES = 3;

const DAY_MS = 24 * 60 * 60 * 1000;
const TWO_MINUTES_MS = 2 * 60 * 1000;

export type OrdersClient = Pick<SpApiClient, "searchAllOrderPages">;
export type WorkerLogger = ReturnType<typeof createSpApiLogger>;

export interface OrdersSyncDeps {
  db: Database;
  createClient: (sellerAccountId: string, marketplaceId?: string) => OrdersClient;
  logger: WorkerLogger;
  /** Optional fallback when seller_accounts.marketplace_id is absent (unused when set in DB). */
  marketplaceId?: string;
  backfillDays: number;
  overlapMinutes: number;
  /** Maximum time span per searchOrders window (defaults to 24 hours). */
  windowMs?: number;
  /** Minimum window size when bisecting an overflowing window (defaults to 15 minutes). */
  minWindowMs?: number;
  /** Failures before an order in order_sync_failures is quarantined (defaults to 3). */
  maxOrderFailures?: number;
  now?: () => Date;
  /** When aborted, the current page finishes, the lease is released and no further work starts. */
  signal?: AbortSignal;
}

export type AccountSyncStatus =
  "success" | "failed" | "auth_failed" | "aborted" | "skipped_lease_held" | "skipped_auth_error";

export interface AccountSyncResult {
  accountId: string;
  status: AccountSyncStatus;
  pages: number;
  ordersSeen: number;
  ordersSaved: number;
  failures: number;
  quarantined: number;
  durationMs: number;
}

interface SyncWindow {
  mode: "created" | "updated";
  start: Date;
  /** Exclusive upper bound for bounded windows; omitted for the final open-ended tail. */
  end?: Date;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function parseValidDate(value: string | undefined): Date | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : new Date(ms);
}

/**
 * Plans searchOrders windows for [rangeStart, syncStartedAt]. Normal short runs stay a single
 * open-ended window; catch-ups longer than `windowMs` split into bounded windows up to the
 * overlap/2-minute safety bound, followed by one open-ended tail.
 */
function planSyncWindows(
  cursorTime: Date | null,
  syncStartedAt: Date,
  backfillDays: number,
  overlapMinutes: number,
  windowMs: number,
): SyncWindow[] {
  const mode: SyncWindow["mode"] = cursorTime ? "updated" : "created";
  const rangeStart = cursorTime ?? new Date(syncStartedAt.getTime() - backfillDays * DAY_MS);
  const safeBeforeMs =
    syncStartedAt.getTime() - Math.max(overlapMinutes * 60 * 1000, TWO_MINUTES_MS);

  if (
    syncStartedAt.getTime() - rangeStart.getTime() <= windowMs ||
    safeBeforeMs <= rangeStart.getTime()
  ) {
    return [{ mode, start: rangeStart }];
  }

  const windows: SyncWindow[] = [];
  for (let from = rangeStart.getTime(); from < safeBeforeMs; from += windowMs) {
    const to = Math.min(from + windowMs, safeBeforeMs);
    windows.push({ mode, start: new Date(from), end: new Date(to) });
  }
  windows.push({ mode, start: new Date(safeBeforeMs) });
  return windows;
}

function buildWindowSearchParams(marketplaceId: string, window: SyncWindow): SearchOrdersParams {
  const base: SearchOrdersParams = {
    marketplaceIds: [marketplaceId],
    includedData: [...ORDERS_INCLUDED_DATA],
    maxResultsPerPage: ORDERS_MAX_RESULTS_PER_PAGE,
  };
  if (window.mode === "updated") {
    return {
      ...base,
      lastUpdatedAfter: window.start.toISOString(),
      ...(window.end ? { lastUpdatedBefore: window.end.toISOString() } : {}),
    };
  }
  return {
    ...base,
    createdAfter: window.start.toISOString(),
    ...(window.end ? { createdBefore: window.end.toISOString() } : {}),
  };
}

function splitOverflowingWindow(
  window: SyncWindow,
  syncStartedAt: Date,
  overlapMinutes: number,
  minWindowMs: number,
): SyncWindow[] | null {
  if (!window.end) {
    const splitEndMs =
      syncStartedAt.getTime() - Math.max(overlapMinutes * 60 * 1000, TWO_MINUTES_MS);
    const spanMs = splitEndMs - window.start.getTime();
    if (spanMs <= minWindowMs) return null;
    const mid = new Date(window.start.getTime() + Math.floor(spanMs / 2));
    if (mid.getTime() <= window.start.getTime() || mid.getTime() >= splitEndMs) return null;
    const splitEnd = new Date(splitEndMs);
    return [
      { mode: window.mode, start: window.start, end: mid },
      { mode: window.mode, start: mid, end: splitEnd },
      { mode: window.mode, start: splitEnd },
    ];
  }

  const spanMs = window.end.getTime() - window.start.getTime();
  if (spanMs <= minWindowMs) return null;
  const mid = new Date(window.start.getTime() + Math.floor(spanMs / 2));
  if (mid.getTime() <= window.start.getTime() || mid.getTime() >= window.end.getTime()) {
    return null;
  }
  return [
    { mode: window.mode, start: window.start, end: mid },
    { mode: window.mode, start: mid, end: window.end },
  ];
}

async function persistOrder(
  db: Database,
  accountId: string,
  order: Order,
  requestId?: string | null,
): Promise<boolean> {
  const saved = await saveOrder(db, accountId, order, {
    rawPayload: {
      source: ORDERS_RAW_PAYLOAD_SOURCE,
      requestId: requestId ?? null,
    },
  });
  return saved.saved;
}

/** Postgres error code (SQLSTATE) on the error or anywhere in its cause chain. */
function postgresCode(error: unknown): string | null {
  for (let current = error, depth = 0; current && depth < 5; depth += 1) {
    if (typeof current !== "object") return null;
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

/**
 * True when the order itself is at fault, so retrying the same payload cannot succeed: its data
 * failed validation, or Postgres rejected its values (SQLSTATE class 22 data exception or 23
 * integrity constraint). Anything else (deadlock, serialization failure, lost connection) is
 * temporary and must not count toward quarantine.
 */
export function isOrderDataError(error: unknown): boolean {
  if (error instanceof OrderValidationError) return true;
  const code = postgresCode(error);
  return code !== null && (code.startsWith("22") || code.startsWith("23"));
}

/** Schema problems as "path: message" only; field values never go into the error text. */
export function schemaFailureMessage(
  issues: readonly { path: PropertyKey[]; message: string }[],
): string {
  const details = issues
    .slice(0, 5)
    .map((issue) => `${issue.path.map(String).join(".") || "(order)"}: ${issue.message}`)
    .join("; ");
  return `Order failed schema validation: ${details}`;
}

function shouldSkipQuarantined(
  existing: OrderSyncFailureRecord | undefined,
  parsedUpdated: Date | null,
): boolean {
  if (!existing?.quarantinedAt) return false;
  if (parsedUpdated === null) return true;
  if (existing.orderLastUpdatedTime === null) return false;
  return parsedUpdated.getTime() <= existing.orderLastUpdatedTime.getTime();
}

async function retryPendingOrderFailures(
  deps: OrdersSyncDeps,
  accountId: string,
  unresolvedByOrderId: Map<string, OrderSyncFailureRecord>,
  maxOrderFailures: number,
  result: AccountSyncResult,
): Promise<boolean> {
  const { db, logger } = deps;
  for (const row of unresolvedByOrderId.values()) {
    if (deps.signal?.aborted) {
      return true;
    }
    if (row.quarantinedAt) continue;

    try {
      // A payload dead-lettered for its schema is checked again before it can be saved.
      const parsed = orderSchema.safeParse(row.payload);
      if (!parsed.success) {
        throw new OrderValidationError(
          row.amazonOrderId,
          schemaFailureMessage(parsed.error.issues),
        );
      }
      const saved = await persistOrder(db, accountId, parsed.data);
      if (saved) {
        result.ordersSaved += 1;
      }
      await resolveOrderSyncFailure(db, accountId, row.amazonOrderId);
      unresolvedByOrderId.delete(row.amazonOrderId);
    } catch (error: unknown) {
      const msg = errorMessage(error);
      if (!isOrderDataError(error)) {
        // A temporary failure is not the order's fault: fail the run, leave the row as it is.
        logger.error(
          { accountId, orderId: row.amazonOrderId, error: msg },
          "Dead-letter retry hit a temporary error; not counted toward quarantine",
        );
        throw error;
      }
      const updated = await recordOrderSyncFailure(db, {
        sellerAccountId: accountId,
        amazonOrderId: row.amazonOrderId,
        orderLastUpdatedTime: row.orderLastUpdatedTime,
        errorMessage: msg,
        payload: row.payload,
        quarantineAfter: maxOrderFailures,
      });
      unresolvedByOrderId.set(row.amazonOrderId, updated);
      if (updated.quarantinedAt) {
        result.quarantined += 1;
        logger.warn(
          { accountId, orderId: row.amazonOrderId, failureCount: updated.failureCount },
          "Order quarantined after repeated dead-letter retries",
        );
      } else {
        logger.warn(
          {
            accountId,
            orderId: row.amazonOrderId,
            failureCount: updated.failureCount,
            error: msg,
          },
          "Dead-letter order retry failed",
        );
      }
    }
  }
  return false;
}

/**
 * Syncs orders for one seller account under a sync_state lease.
 * Splits large catch-ups into time windows, persists progress only when a window has been fully
 * fetched, and quarantines failing orders in `order_sync_failures` so a single poison order never
 * blocks the cursor.
 */
export async function syncAccountOrders(
  deps: OrdersSyncDeps,
  accountId: string,
  accountMarketplaceId?: string,
): Promise<AccountSyncResult> {
  const { db, logger } = deps;
  const startedMs = performance.now();
  const syncStartedAt = (deps.now ?? (() => new Date()))();
  const windowMs = deps.windowMs ?? ORDERS_SYNC_WINDOW_MS;
  const minWindowMs = deps.minWindowMs ?? ORDERS_MIN_WINDOW_MS;
  const maxOrderFailures = deps.maxOrderFailures ?? ORDERS_MAX_ORDER_FAILURES;

  const result: AccountSyncResult = {
    accountId,
    status: "failed",
    pages: 0,
    ordersSeen: 0,
    ordersSaved: 0,
    failures: 0,
    quarantined: 0,
    durationMs: 0,
  };
  const finish = (status: AccountSyncStatus): AccountSyncResult => {
    result.status = status;
    result.durationMs = Math.round(performance.now() - startedMs);
    logger.info(result, "Orders sync finished for account");
    return result;
  };

  const lease = await acquireLease(db, accountId, ORDERS_STREAM, ORDERS_LEASE_TTL_SECONDS);
  if (!lease) {
    return finish("skipped_lease_held");
  }

  let status: AccountSyncStatus;
  let leaseHeld = true;
  try {
    const unresolvedRows = await listUnresolvedOrderSyncFailures(db, accountId);
    const unresolvedByOrderId = new Map<string, OrderSyncFailureRecord>(
      unresolvedRows.map((row) => [row.amazonOrderId, row]),
    );

    let aborted = await retryPendingOrderFailures(
      deps,
      accountId,
      unresolvedByOrderId,
      maxOrderFailures,
      result,
    );

    const marketplaceId = await resolveAccountMarketplaceId(
      db,
      accountId,
      accountMarketplaceId,
      deps.marketplaceId,
    );
    const client = deps.createClient(accountId, marketplaceId);
    const windowQueue = aborted
      ? []
      : planSyncWindows(
          lease.cursorTime,
          syncStartedAt,
          deps.backfillDays,
          deps.overlapMinutes,
          windowMs,
        );
    const finalCursor = new Date(syncStartedAt.getTime() - deps.overlapMinutes * 60 * 1000);
    let stoppedAtMaxPages = false;

    while (windowQueue.length > 0 && !aborted) {
      const window = windowQueue.shift();
      if (!window) break;

      const deadLetterInvalidOrder = async (
        invalid: InvalidOrderPayload,
        requestId: string | undefined,
      ): Promise<void> => {
        if (invalid.orderId === null) {
          // Without an order ID there is no dead-letter row to track it, so fail the window
          // rather than skip the order silently.
          throw new SpApiSchemaError({
            requestId,
            issues: invalid.issues,
            message: `searchOrders returned an order without a valid orderId (page position ${invalid.index}); it cannot be dead-lettered`,
          });
        }
        const parsedUpdated = parseValidDate(invalid.lastUpdatedTime ?? undefined);
        const existing = unresolvedByOrderId.get(invalid.orderId);
        if (shouldSkipQuarantined(existing, parsedUpdated)) {
          logger.warn(
            { accountId, orderId: invalid.orderId },
            "Skipping quarantined order in orders sync",
          );
          return;
        }
        result.failures += 1;
        const msg = schemaFailureMessage(invalid.issues);
        logger.error(
          { accountId, orderId: invalid.orderId, error: msg },
          "Order failed validation",
        );
        const recorded = await recordOrderSyncFailure(db, {
          sellerAccountId: accountId,
          amazonOrderId: invalid.orderId,
          orderLastUpdatedTime: parsedUpdated,
          errorMessage: msg,
          payload: invalid.payload,
          quarantineAfter: maxOrderFailures,
        });
        unresolvedByOrderId.set(invalid.orderId, recorded);
        if (recorded.quarantinedAt) {
          result.quarantined += 1;
          logger.warn(
            { accountId, orderId: invalid.orderId, failureCount: recorded.failureCount },
            "Order quarantined after repeated sync failures",
          );
        }
      };

      const params = buildWindowSearchParams(marketplaceId, window);
      let morePagesRemain = false;
      let ordersSeenInWindow = 0;

      for await (const page of client.searchAllOrderPages(params, {
        maxPages: ORDERS_MAX_PAGES,
      })) {
        result.pages += 1;

        const pageEntries: {
          order: Order;
          existingFailure: OrderSyncFailureRecord | undefined;
          parsedUpdated: Date | null;
        }[] = [];

        for (const order of page.orders) {
          result.ordersSeen += 1;
          ordersSeenInWindow += 1;
          const parsedUpdated = parseValidDate(order.lastUpdatedTime);

          const existingFailure = unresolvedByOrderId.get(order.orderId);
          if (shouldSkipQuarantined(existingFailure, parsedUpdated)) {
            logger.warn(
              { accountId, orderId: order.orderId },
              "Skipping quarantined order in orders sync",
            );
            continue;
          }
          pageEntries.push({ order, existingFailure, parsedUpdated });
        }

        if (pageEntries.length > 0) {
          const saveSingleEntry = async (entry: (typeof pageEntries)[number]) => {
            try {
              const saved = await persistOrder(db, accountId, entry.order, page.requestId);
              if (saved) {
                result.ordersSaved += 1;
              }
              if (entry.existingFailure && unresolvedByOrderId.has(entry.order.orderId)) {
                await resolveOrderSyncFailure(db, accountId, entry.order.orderId);
                unresolvedByOrderId.delete(entry.order.orderId);
              }
            } catch (error: unknown) {
              const msg = errorMessage(error);
              if (!isOrderDataError(error)) {
                // Temporary (deadlock, lost connection): fail the run so the window's cursor
                // holds and the next run retries it, instead of blaming this order.
                logger.error(
                  { accountId, orderId: entry.order.orderId, error: msg },
                  "Temporary error saving order; not counted toward quarantine",
                );
                throw error;
              }
              result.failures += 1;
              logger.error(
                { accountId, orderId: entry.order.orderId, error: msg },
                "Failed to save order",
              );
              const recorded = await recordOrderSyncFailure(db, {
                sellerAccountId: accountId,
                amazonOrderId: entry.order.orderId,
                orderLastUpdatedTime: entry.parsedUpdated,
                errorMessage: msg,
                payload: entry.order,
                quarantineAfter: maxOrderFailures,
              });
              unresolvedByOrderId.set(entry.order.orderId, recorded);
              if (recorded.quarantinedAt) {
                result.quarantined += 1;
                logger.warn(
                  { accountId, orderId: entry.order.orderId, failureCount: recorded.failureCount },
                  "Order quarantined after repeated sync failures",
                );
              }
            }
          };

          try {
            const batchResults = await saveOrders(
              db,
              accountId,
              pageEntries.map((entry) => ({
                order: entry.order,
                requestId: page.requestId ?? null,
              })),
              { rawPayloadSource: ORDERS_RAW_PAYLOAD_SOURCE },
            );
            for (let i = 0; i < pageEntries.length; i += 1) {
              const entry = pageEntries[i];
              const saved = batchResults[i];
              if (!entry || !saved) continue;
              if (saved.saved) {
                result.ordersSaved += 1;
              }
              if (entry.existingFailure && unresolvedByOrderId.has(entry.order.orderId)) {
                await resolveOrderSyncFailure(db, accountId, entry.order.orderId);
                unresolvedByOrderId.delete(entry.order.orderId);
              }
            }
          } catch (error: unknown) {
            logger.warn(
              { accountId, orders: pageEntries.length, error: errorMessage(error) },
              "Batch save failed; retrying the page's orders one by one",
            );
            // Fall back per order so one malformed order never drops valid orders on the page.
            for (const entry of pageEntries) {
              await saveSingleEntry(entry);
            }
          }
        }

        // Orders that failed schema validation go to the dead-letter table one by one, after the
        // valid orders are saved, so one malformed order never fails the window or blocks the
        // valid orders around it.
        for (const invalid of page.invalidOrders) {
          result.ordersSeen += 1;
          ordersSeenInWindow += 1;
          await deadLetterInvalidOrder(invalid, page.requestId);
        }

        // The cursor does not move per page: Amazon does not document the order of the orders
        // in a page or across pages, so a crash mid-window could skip older orders. Progress is
        // committed only when the whole window has been fetched (below).

        if (!(await renewLease(db, accountId, ORDERS_STREAM, ORDERS_LEASE_TTL_SECONDS))) {
          // Another process may now hold the lease; do not release it in finally.
          leaseHeld = false;
          throw new Error("Orders sync lease expired before the run finished");
        }

        morePagesRemain = Boolean(page.pagination?.nextToken);
        if (deps.signal?.aborted) {
          aborted = true;
          break;
        }
      }

      if (aborted) {
        break;
      }

      if (morePagesRemain) {
        const subWindows =
          ordersSeenInWindow > 0
            ? splitOverflowingWindow(window, syncStartedAt, deps.overlapMinutes, minWindowMs)
            : null;
        if (subWindows) {
          logger.warn(
            {
              accountId,
              windowStart: window.start.toISOString(),
              windowEnd: window.end?.toISOString() ?? null,
              splitInto: subWindows.length,
            },
            "Orders sync window hit page limit; splitting into smaller time windows",
          );
          windowQueue.unshift(...subWindows);
          continue;
        }
        stoppedAtMaxPages = true;
        break;
      }

      if (window.end) {
        await advanceSyncCursor(db, accountId, ORDERS_STREAM, window.end);
      }
    }

    if (aborted) {
      status = "aborted";
    } else if (stoppedAtMaxPages) {
      await markSyncFailure(
        db,
        accountId,
        ORDERS_STREAM,
        `Stopped after ${ORDERS_MAX_PAGES} pages with more pages remaining`,
      );
      status = "failed";
    } else if (result.failures > 0) {
      await advanceSyncCursor(db, accountId, ORDERS_STREAM, finalCursor);
      await markSyncFailure(
        db,
        accountId,
        ORDERS_STREAM,
        `${result.failures} of ${result.ordersSeen} order(s) failed to save`,
      );
      status = "failed";
    } else {
      await markSyncSuccess(db, accountId, ORDERS_STREAM, finalCursor);
      status = "success";
    }
  } catch (error: unknown) {
    status = error instanceof SpApiAuthError ? "auth_failed" : "failed";
    logger.error({ accountId, error: errorMessage(error) }, "Orders sync failed");
    try {
      await markSyncFailure(db, accountId, ORDERS_STREAM, errorMessage(error));
    } catch (markError: unknown) {
      logger.error({ accountId, error: errorMessage(markError) }, "Failed to record sync failure");
    }
  } finally {
    if (leaseHeld) {
      try {
        await releaseLease(db, accountId, ORDERS_STREAM);
      } catch (releaseError: unknown) {
        logger.error({ accountId, error: errorMessage(releaseError) }, "Failed to release lease");
      }
    }
  }

  return finish(status);
}

/**
 * Syncs orders for every seller account in turn. After an SpApiAuthError the remaining
 * accounts are skipped for this run, because all accounts share the same LWA credentials.
 */
export async function syncAllAccountsOrders(deps: OrdersSyncDeps): Promise<AccountSyncResult[]> {
  const accounts = await deps.db
    .select({ id: sellerAccounts.id, marketplaceId: sellerAccounts.marketplaceId })
    .from(sellerAccounts)
    .orderBy(sellerAccounts.createdAt);

  const results: AccountSyncResult[] = [];
  let authFailed = false;

  for (const account of accounts) {
    if (deps.signal?.aborted) {
      break;
    }
    if (authFailed) {
      const skipped: AccountSyncResult = {
        accountId: account.id,
        status: "skipped_auth_error",
        pages: 0,
        ordersSeen: 0,
        ordersSaved: 0,
        failures: 0,
        quarantined: 0,
        durationMs: 0,
      };
      deps.logger.warn(skipped, "Orders sync skipped: SP-API auth failed earlier in this run");
      results.push(skipped);
      continue;
    }

    const accountResult = await syncAccountOrders(deps, account.id, account.marketplaceId);
    results.push(accountResult);
    authFailed = accountResult.status === "auth_failed";
  }

  return results;
}
