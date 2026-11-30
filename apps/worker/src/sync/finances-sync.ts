import {
  acquireLease,
  listOrderIdsForFinanceSync,
  markSyncFailure,
  markSyncSuccess,
  releaseLease,
  renewLease,
  saveFinTransactions,
  saveRawPayload,
  sellerAccounts,
  type Database,
} from "@amazonxbaj/db";
import { SpApiAuthError, type SpApiClient } from "@amazonxbaj/spapi";
import { resolveAccountMarketplaceId } from "./account-marketplace.js";
import type { WorkerLogger } from "./orders-sync.js";

export const FINANCES_STREAM = "finances";
export const FINANCES_LEASE_TTL_SECONDS = 30 * 60;
export const FINANCES_RAW_PAYLOAD_SOURCE = "finances_v2024_06_19";
const DAY_MS = 24 * 60 * 60 * 1000;

export type FinancesClient = Pick<SpApiClient, "listOrderTransactions">;

export interface FinancesSyncDeps {
  db: Database;
  createClient: (sellerAccountId: string, marketplaceId?: string) => FinancesClient;
  logger: WorkerLogger;
  marketplaceId?: string;
  lookbackDays: number;
  now?: () => Date;
  signal?: AbortSignal;
}

export type FinancesSyncStatus =
  "success" | "failed" | "auth_failed" | "aborted" | "skipped_lease_held" | "skipped_auth_error";

export interface FinancesSyncResult {
  accountId: string;
  status: FinancesSyncStatus;
  ordersChecked: number;
  ordersWithTransactions: number;
  transactionsSaved: number;
  failures: number;
  durationMs: number;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Syncs Finances API v2024-06-19 transactions for one seller account under a sync_state lease.
 * Checks orders missing transactions and re-checks recent orders/returns to handle 48h lag and
 * refunds. Updates lastSuccessAt only when every checked order succeeds.
 */
export async function syncAccountFinances(
  deps: FinancesSyncDeps,
  accountId: string,
  accountMarketplaceId?: string,
): Promise<FinancesSyncResult> {
  const { db, logger } = deps;
  const startedMs = performance.now();
  const syncStartedAt = (deps.now ?? (() => new Date()))();
  const result: FinancesSyncResult = {
    accountId,
    status: "failed",
    ordersChecked: 0,
    ordersWithTransactions: 0,
    transactionsSaved: 0,
    failures: 0,
    durationMs: 0,
  };
  const finish = (status: FinancesSyncStatus): FinancesSyncResult => {
    result.status = status;
    result.durationMs = Math.round(performance.now() - startedMs);
    logger.info(result, "Finances sync finished for account");
    return result;
  };

  if (!(await acquireLease(db, accountId, FINANCES_STREAM, FINANCES_LEASE_TTL_SECONDS))) {
    return finish("skipped_lease_held");
  }

  let status: FinancesSyncStatus;
  let leaseHeld = true;
  try {
    const marketplaceId = await resolveAccountMarketplaceId(
      db,
      accountId,
      accountMarketplaceId,
      deps.marketplaceId,
    );
    const client = deps.createClient(accountId, marketplaceId);
    const lookbackSince = new Date(syncStartedAt.getTime() - deps.lookbackDays * DAY_MS);
    const orderIds = await listOrderIdsForFinanceSync(db, accountId, lookbackSince);
    let aborted = false;

    for (const amazonOrderId of orderIds) {
      if (deps.signal?.aborted) {
        aborted = true;
        break;
      }

      result.ordersChecked += 1;
      try {
        const transactions = await client.listOrderTransactions(amazonOrderId, { marketplaceId });
        if (transactions.length > 0) {
          result.ordersWithTransactions += 1;
          for (const tx of transactions) {
            await saveRawPayload(db, {
              sellerAccountId: accountId,
              source: FINANCES_RAW_PAYLOAD_SOURCE,
              externalId: tx.transactionId?.trim() || amazonOrderId,
              payload: tx,
            });
          }
          result.transactionsSaved += await saveFinTransactions(db, accountId, transactions, {
            amazonOrderId,
          });
        }

        if (!(await renewLease(db, accountId, FINANCES_STREAM, FINANCES_LEASE_TTL_SECONDS))) {
          leaseHeld = false;
          throw new Error("Finances sync lease expired before the run finished");
        }
      } catch (error: unknown) {
        if (error instanceof SpApiAuthError || !leaseHeld) throw error;
        result.failures += 1;
        logger.error(
          { accountId, amazonOrderId, error: errorMessage(error) },
          "Failed to sync finances for order",
        );
      }
    }

    if (aborted) {
      status = "aborted";
    } else if (result.failures > 0) {
      await markSyncFailure(
        db,
        accountId,
        FINANCES_STREAM,
        `${result.failures} of ${result.ordersChecked} order(s) failed finances sync`,
      );
      status = "failed";
    } else {
      await markSyncSuccess(db, accountId, FINANCES_STREAM, syncStartedAt);
      status = "success";
    }
  } catch (error: unknown) {
    status = error instanceof SpApiAuthError ? "auth_failed" : "failed";
    logger.error({ accountId, error: errorMessage(error) }, "Finances sync failed");
    try {
      await markSyncFailure(db, accountId, FINANCES_STREAM, errorMessage(error));
    } catch (markError: unknown) {
      logger.error(
        { accountId, error: errorMessage(markError) },
        "Failed to record finances sync failure",
      );
    }
  } finally {
    if (leaseHeld) {
      try {
        await releaseLease(db, accountId, FINANCES_STREAM);
      } catch (releaseError: unknown) {
        logger.error(
          { accountId, error: errorMessage(releaseError) },
          "Failed to release finances lease",
        );
      }
    }
  }

  return finish(status);
}

/**
 * Syncs finances for every seller account in turn. After an SpApiAuthError the remaining accounts
 * are skipped for this run because all accounts share the same LWA credentials.
 */
export async function syncAllAccountsFinances(
  deps: FinancesSyncDeps,
): Promise<FinancesSyncResult[]> {
  const accounts = await deps.db
    .select({ id: sellerAccounts.id, marketplaceId: sellerAccounts.marketplaceId })
    .from(sellerAccounts)
    .orderBy(sellerAccounts.createdAt);

  const results: FinancesSyncResult[] = [];
  let authFailed = false;

  for (const account of accounts) {
    if (deps.signal?.aborted) break;
    if (authFailed) {
      const skipped: FinancesSyncResult = {
        accountId: account.id,
        status: "skipped_auth_error",
        ordersChecked: 0,
        ordersWithTransactions: 0,
        transactionsSaved: 0,
        failures: 0,
        durationMs: 0,
      };
      deps.logger.warn(skipped, "Finances sync skipped: SP-API auth failed earlier in this run");
      results.push(skipped);
      continue;
    }

    const accountResult = await syncAccountFinances(deps, account.id, account.marketplaceId);
    results.push(accountResult);
    authFailed = accountResult.status === "auth_failed";
  }

  return results;
}
