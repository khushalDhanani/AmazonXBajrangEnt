import {
  acquireLease,
  getFinanceSummarySyncStart,
  markSyncFailure,
  markSyncSuccess,
  releaseLease,
  saveFinancialSummaries,
  saveRawPayload,
  sellerAccounts,
  type Database,
} from "@amazonxbaj/db";
import { IST_OFFSET_MS } from "@amazonxbaj/shared";
import type { SpApiClient } from "@amazonxbaj/spapi";
import { resolveAccountMarketplaceId } from "./account-marketplace.js";
import type { WorkerLogger } from "./orders-sync.js";

export const FINANCE_SUMMARY_STREAM = "finances_summary";
export const FINANCE_SUMMARY_LEASE_TTL_SECONDS = 30 * 60;
export const FINANCE_SUMMARY_RAW_PAYLOAD_SOURCE = "finances_summary_v2024_06_19";

export type FinanceSummaryClient = Pick<SpApiClient, "listFinancialSummaries">;

export interface FinanceSummarySyncDeps {
  db: Database;
  createClient: (sellerAccountId: string, marketplaceId?: string) => FinanceSummaryClient;
  logger: WorkerLogger;
  marketplaceId?: string;
  now?: () => Date;
}

export interface FinanceSummarySyncResult {
  accountId: string;
  status: "success" | "failed" | "skipped_lease_held";
  months: string[];
}

/** Calendar date in Asia/Kolkata (YYYY-MM-DD) of an instant, independent of the machine zone. */
function istDate(instant: Date): string {
  return new Date(instant.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function monthStart(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

function nextMonth(start: string): string {
  const [year, month] = start.split("-").map(Number);
  const next = new Date(Date.UTC(year ?? 0, month ?? 0, 1));
  return next.toISOString().slice(0, 10);
}

function lastDayOfMonth(start: string): string {
  return new Date(Date.parse(`${nextMonth(start)}T00:00:00Z`) - 86_400_000)
    .toISOString()
    .slice(0, 10);
}

/**
 * The months to fetch, each ending at the earlier of its last day and yesterday in India time
 * (a future end date is not proven to be accepted). The first run goes back to the month of the
 * earliest stored order; later runs re-fetch only the previous and current months.
 */
export function summaryPeriods(
  now: Date,
  earliestOrderDate: string | null,
  firstRun: boolean,
): { periodStart: string; periodEnd: string }[] {
  const yesterday = istDate(new Date(now.getTime() - 86_400_000));
  const lastMonth = monthStart(yesterday);
  const previous = monthStart(
    new Date(Date.parse(`${lastMonth}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10),
  );
  const start = firstRun && earliestOrderDate ? monthStart(earliestOrderDate) : previous;
  const periods: { periodStart: string; periodEnd: string }[] = [];
  for (let month = start; month <= lastMonth; month = nextMonth(month)) {
    const end = lastDayOfMonth(month);
    periods.push({ periodStart: month, periodEnd: end < yesterday ? end : yesterday });
  }
  return periods;
}

/** Fetches and stores Amazon's monthly financial summaries for one seller account. */
export async function syncAccountFinanceSummaries(
  deps: FinanceSummarySyncDeps,
  accountId: string,
  accountMarketplaceId?: string,
): Promise<FinanceSummarySyncResult> {
  const { db, logger } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const result: FinanceSummarySyncResult = { accountId, status: "failed", months: [] };

  if (
    !(await acquireLease(db, accountId, FINANCE_SUMMARY_STREAM, FINANCE_SUMMARY_LEASE_TTL_SECONDS))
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
    const { hasSucceeded, earliestOrderTime } = await getFinanceSummarySyncStart(db, accountId);
    const periods = summaryPeriods(
      now,
      earliestOrderTime ? istDate(earliestOrderTime) : null,
      !hasSucceeded,
    );

    const client = deps.createClient(accountId, marketplaceId);
    for (const period of periods) {
      const summaries = await client.listFinancialSummaries({ ...period, marketplaceId });
      await saveRawPayload(db, {
        sellerAccountId: accountId,
        source: FINANCE_SUMMARY_RAW_PAYLOAD_SOURCE,
        externalId: `${marketplaceId}:${period.periodStart}`,
        payload: summaries,
      });
      await saveFinancialSummaries(db, accountId, {
        marketplaceId,
        ...period,
        summaries,
        fetchedAt: now,
      });
      result.months.push(period.periodStart);
    }
    await markSyncSuccess(db, accountId, FINANCE_SUMMARY_STREAM, now);
    result.status = "success";
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error({ accountId, error: message }, "Finance summary sync failed");
    try {
      await markSyncFailure(db, accountId, FINANCE_SUMMARY_STREAM, message);
    } catch (markError: unknown) {
      logger.error(
        { accountId, error: markError instanceof Error ? markError.message : String(markError) },
        "Failed to record finance summary sync failure",
      );
    }
  } finally {
    try {
      await releaseLease(db, accountId, FINANCE_SUMMARY_STREAM);
    } catch (releaseError: unknown) {
      logger.error(
        {
          accountId,
          error: releaseError instanceof Error ? releaseError.message : String(releaseError),
        },
        "Failed to release finance summary lease",
      );
    }
  }
  logger.info(result, "Finance summary sync finished for account");
  return result;
}

/** Runs the summary sync for every seller account in turn. */
export async function syncAllAccountsFinanceSummaries(
  deps: FinanceSummarySyncDeps,
): Promise<FinanceSummarySyncResult[]> {
  const accounts = await deps.db
    .select({ id: sellerAccounts.id, marketplaceId: sellerAccounts.marketplaceId })
    .from(sellerAccounts)
    .orderBy(sellerAccounts.createdAt);
  const results: FinanceSummarySyncResult[] = [];
  for (const account of accounts) {
    results.push(await syncAccountFinanceSummaries(deps, account.id, account.marketplaceId));
  }
  return results;
}
