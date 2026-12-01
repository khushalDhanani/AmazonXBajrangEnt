import {
  acquireLease,
  markSyncFailure,
  markSyncSuccess,
  releaseLease,
  saveFinancialBalances,
  saveRawPayload,
  sellerAccounts,
  type Database,
} from "@amazonxbaj/db";
import { IST_OFFSET_MS } from "@amazonxbaj/shared";
import type { SpApiClient } from "@amazonxbaj/spapi";
import { resolveAccountMarketplaceId } from "./account-marketplace.js";
import type { WorkerLogger } from "./orders-sync.js";

export const FINANCE_BALANCES_STREAM = "finances_balances";
export const FINANCE_BALANCES_LEASE_TTL_SECONDS = 30 * 60;
export const FINANCE_BALANCES_RAW_PAYLOAD_SOURCE = "finances_balances_v2024_06_19";

export type FinanceBalancesClient = Pick<SpApiClient, "listBalances">;

export interface FinanceBalancesSyncDeps {
  db: Database;
  createClient: (sellerAccountId: string, marketplaceId?: string) => FinanceBalancesClient;
  logger: WorkerLogger;
  marketplaceId?: string;
  now?: () => Date;
}

export interface FinanceBalancesSyncResult {
  accountId: string;
  status: "success" | "failed" | "skipped_lease_held";
  snapshotDate: string;
  balances: number;
}

/**
 * Fetches Amazon's point-in-time balances for one seller account and stores them as today's
 * snapshot (Asia/Kolkata day). Its own stream, so a refused or failing listBalances never marks the
 * monthly summary sync as failed.
 */
export async function syncAccountFinanceBalances(
  deps: FinanceBalancesSyncDeps,
  accountId: string,
  accountMarketplaceId?: string,
): Promise<FinanceBalancesSyncResult> {
  const { db, logger } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const snapshotDate = new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
  const result: FinanceBalancesSyncResult = {
    accountId,
    status: "failed",
    snapshotDate,
    balances: 0,
  };

  if (
    !(await acquireLease(
      db,
      accountId,
      FINANCE_BALANCES_STREAM,
      FINANCE_BALANCES_LEASE_TTL_SECONDS,
    ))
  ) {
    result.status = "skipped_lease_held";
    return result;
  }

  try {
    const marketplaceId = await resolveAccountMarketplaceId(
      db,
      accountId,
      accountMarketplaceId,
      deps.marketplaceId,
    );
    const balances = await deps.createClient(accountId, marketplaceId).listBalances({
      marketplaceId,
    });
    await saveRawPayload(db, {
      sellerAccountId: accountId,
      source: FINANCE_BALANCES_RAW_PAYLOAD_SOURCE,
      externalId: `${marketplaceId}:${snapshotDate}`,
      payload: balances,
    });
    result.balances = await saveFinancialBalances(db, accountId, {
      marketplaceId,
      snapshotDate,
      balances,
      fetchedAt: now,
    });
    await markSyncSuccess(db, accountId, FINANCE_BALANCES_STREAM, now);
    result.status = "success";
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error({ accountId, error: message }, "Finance balances sync failed");
    try {
      await markSyncFailure(db, accountId, FINANCE_BALANCES_STREAM, message);
    } catch (markError: unknown) {
      logger.error(
        { accountId, error: markError instanceof Error ? markError.message : String(markError) },
        "Failed to record finance balances sync failure",
      );
    }
  } finally {
    try {
      await releaseLease(db, accountId, FINANCE_BALANCES_STREAM);
    } catch (releaseError: unknown) {
      logger.error(
        {
          accountId,
          error: releaseError instanceof Error ? releaseError.message : String(releaseError),
        },
        "Failed to release finance balances lease",
      );
    }
  }
  logger.info(result, "Finance balances sync finished for account");
  return result;
}

/** Runs the balances sync for every seller account in turn. */
export async function syncAllAccountsFinanceBalances(
  deps: FinanceBalancesSyncDeps,
): Promise<FinanceBalancesSyncResult[]> {
  const accounts = await deps.db
    .select({ id: sellerAccounts.id, marketplaceId: sellerAccounts.marketplaceId })
    .from(sellerAccounts)
    .orderBy(sellerAccounts.createdAt);
  const results: FinanceBalancesSyncResult[] = [];
  for (const account of accounts) {
    results.push(await syncAccountFinanceBalances(deps, account.id, account.marketplaceId));
  }
  return results;
}
