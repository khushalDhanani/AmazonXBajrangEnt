import {
  acquireLease,
  markSyncFailure,
  markSyncSuccess,
  releaseLease,
  renewLease,
  saveOrder,
  saveRawPayload,
  sellerAccounts,
  type Database,
} from "@amazonxbaj/db";
import {
  SpApiAuthError,
  type createSpApiLogger,
  type OrdersIncludedData,
  type SearchOrdersParams,
  type SpApiClient,
} from "@amazonxbaj/spapi";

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
export const ORDERS_RAW_PAYLOAD_SOURCE = "orders_v2026_01_01";

export type OrdersClient = Pick<SpApiClient, "searchAllOrderPages">;
export type WorkerLogger = ReturnType<typeof createSpApiLogger>;

export interface OrdersSyncDeps {
  db: Database;
  createClient: (sellerAccountId: string) => OrdersClient;
  logger: WorkerLogger;
  marketplaceId: string;
  backfillDays: number;
  overlapMinutes: number;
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
  durationMs: number;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function buildSearchParams(
  deps: OrdersSyncDeps,
  cursorTime: Date | null,
  syncStartedAt: Date,
): SearchOrdersParams {
  const base: SearchOrdersParams = {
    marketplaceIds: [deps.marketplaceId],
    includedData: [...ORDERS_INCLUDED_DATA],
    maxResultsPerPage: ORDERS_MAX_RESULTS_PER_PAGE,
  };
  if (cursorTime) {
    return { ...base, lastUpdatedAfter: cursorTime.toISOString() };
  }
  const backfillMs = deps.backfillDays * 24 * 60 * 60 * 1000;
  return { ...base, createdAfter: new Date(syncStartedAt.getTime() - backfillMs).toISOString() };
}

/**
 * Syncs orders for one seller account under a sync_state lease.
 * The cursor moves only when every page was fetched and every order saved.
 */
export async function syncAccountOrders(
  deps: OrdersSyncDeps,
  accountId: string,
): Promise<AccountSyncResult> {
  const { db, logger } = deps;
  const startedMs = performance.now();
  const syncStartedAt = (deps.now ?? (() => new Date()))();
  const result: AccountSyncResult = {
    accountId,
    status: "failed",
    pages: 0,
    ordersSeen: 0,
    ordersSaved: 0,
    failures: 0,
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
    const client = deps.createClient(accountId);
    const params = buildSearchParams(deps, lease.cursorTime, syncStartedAt);
    let morePagesRemain = false;
    let aborted = false;

    for await (const page of client.searchAllOrderPages(params, { maxPages: ORDERS_MAX_PAGES })) {
      result.pages += 1;
      for (const order of page.orders) {
        result.ordersSeen += 1;
        try {
          await saveRawPayload(db, {
            sellerAccountId: accountId,
            source: ORDERS_RAW_PAYLOAD_SOURCE,
            externalId: order.orderId,
            payload: order,
          });
          const saved = await saveOrder(db, accountId, order);
          if (saved.saved) {
            result.ordersSaved += 1;
          }
        } catch (error: unknown) {
          result.failures += 1;
          logger.error(
            { accountId, orderId: order.orderId, error: errorMessage(error) },
            "Failed to save order",
          );
        }
      }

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
      status = "aborted";
    } else if (result.failures > 0) {
      await markSyncFailure(
        db,
        accountId,
        ORDERS_STREAM,
        `${result.failures} of ${result.ordersSeen} order(s) failed to save`,
      );
      status = "failed";
    } else if (morePagesRemain) {
      await markSyncFailure(
        db,
        accountId,
        ORDERS_STREAM,
        `Stopped after ${ORDERS_MAX_PAGES} pages with more pages remaining`,
      );
      status = "failed";
    } else {
      const cursorTime = new Date(syncStartedAt.getTime() - deps.overlapMinutes * 60 * 1000);
      await markSyncSuccess(db, accountId, ORDERS_STREAM, cursorTime);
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
    .select({ id: sellerAccounts.id })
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
        durationMs: 0,
      };
      deps.logger.warn(skipped, "Orders sync skipped: SP-API auth failed earlier in this run");
      results.push(skipped);
      continue;
    }

    const accountResult = await syncAccountOrders(deps, account.id);
    results.push(accountResult);
    authFailed = accountResult.status === "auth_failed";
  }

  return results;
}
