import {
  acquireLease,
  markSyncFailure,
  markSyncSuccess,
  releaseLease,
  renewLease,
  saveOrderReturns,
  saveRawPayload,
  sellerAccounts,
  type Database,
  type OrderReturnInput,
} from "@amazonxbaj/db";
import {
  MFN_RETURNS_MAX_RANGE_DAYS,
  RETURNS_REPORT_TYPES,
  SpApiAuthError,
  SpApiValidationError,
  type ReportRow,
  type SpApiClient,
} from "@amazonxbaj/spapi";
import type { WorkerLogger } from "./orders-sync.js";

export const RETURNS_STREAM = "returns";
/** Long enough for several reports, each polled for up to about 30 minutes; renewed per report. */
export const RETURNS_LEASE_TTL_SECONDS = 60 * 60;
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_RETRY_DELAY_MS = 60_000;

export type ReturnsClient = Pick<SpApiClient, "fetchReportRows">;

export interface ReturnsSyncDeps {
  db: Database;
  createClient: (sellerAccountId: string) => ReturnsClient;
  logger: WorkerLogger;
  marketplaceId: string;
  lookbackDays: number;
  now?: () => Date;
  signal?: AbortSignal;
  /** Attempts per report request; HTTP 429/5xx backoff already happens inside each attempt. */
  maxAttempts?: number;
  /** First retry delay, doubled for each further attempt. */
  retryDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export type ReturnsSyncStatus = "success" | "failed" | "aborted" | "skipped_lease_held";

export interface ReturnsSyncResult {
  accountId: string;
  status: ReturnsSyncStatus;
  reports: number;
  fbaReturnsSaved: number;
  fbaRowsSkipped: number;
  mfnRowsStored: number;
  durationMs: number;
}

/** Splits [start, end) into consecutive windows of at most `maxDays`. */
export function reportWindows(
  start: Date,
  end: Date,
  maxDays: number,
): { start: Date; end: Date }[] {
  const windows: { start: Date; end: Date }[] = [];
  for (let from = start.getTime(); from < end.getTime(); from += maxDays * DAY_MS) {
    windows.push({
      start: new Date(from),
      end: new Date(Math.min(from + maxDays * DAY_MS, end.getTime())),
    });
  }
  return windows;
}

function text(row: ReportRow, key: string): string | null {
  const value = row[key]?.trim();
  return value ? value : null;
}

/**
 * Maps one FBA customer returns row using the documented column keys of
 * GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA. The report has no RMA ID or refund amount, so those
 * stay null. Returns null when a row lacks the order ID, SKU or any return-event identifier.
 */
export function mapFbaReturnRow(row: ReportRow): OrderReturnInput | null {
  const amazonOrderId = text(row, "order-id");
  const sku = text(row, "sku");
  const returnDateText = text(row, "return-date");
  const returnEventId = text(row, "license-plate-number") ?? returnDateText;
  if (!amazonOrderId || !sku || !returnEventId) return null;

  const parsedDate = returnDateText ? Date.parse(returnDateText) : Number.NaN;
  const quantityText = text(row, "quantity");
  return {
    fulfillmentType: "FBA",
    amazonOrderId,
    sku,
    asin: text(row, "asin"),
    returnEventId,
    returnDate: Number.isNaN(parsedDate) ? null : new Date(parsedDate),
    quantity: quantityText && /^\d+$/.test(quantityText) ? Number(quantityText) : null,
    reason: text(row, "reason"),
    status: text(row, "status"),
    rmaId: null,
    refundAmountMinor: null,
    currency: null,
    reportType: RETURNS_REPORT_TYPES.FBA,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function withRetry<T>(
  deps: ReturnsSyncDeps,
  label: string,
  run: () => Promise<T>,
): Promise<T> {
  const maxAttempts = deps.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const baseDelay = deps.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const sleep =
    deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error: unknown) {
      const retryable = !(error instanceof SpApiAuthError || error instanceof SpApiValidationError);
      if (!retryable || attempt >= maxAttempts || deps.signal?.aborted) throw error;
      deps.logger.warn(
        { report: label, attempt, error: errorMessage(error) },
        "Returns report failed, retrying",
      );
      await sleep(baseDelay * 2 ** (attempt - 1));
    }
  }
}

/**
 * Pulls the MFN and FBA returns reports for the last `lookbackDays` (in windows of at most 60
 * days), saving every row raw and upserting mapped FBA returns. MFN rows are stored raw only:
 * the exact MFN column headers are not documented, so they are mapped once verified.
 */
export async function syncAccountReturns(
  deps: ReturnsSyncDeps,
  accountId: string,
): Promise<ReturnsSyncResult> {
  const { db, logger } = deps;
  const startedMs = performance.now();
  const runStartedAt = (deps.now ?? (() => new Date()))();
  const result: ReturnsSyncResult = {
    accountId,
    status: "failed",
    reports: 0,
    fbaReturnsSaved: 0,
    fbaRowsSkipped: 0,
    mfnRowsStored: 0,
    durationMs: 0,
  };
  const finish = (status: ReturnsSyncStatus): ReturnsSyncResult => {
    result.status = status;
    result.durationMs = Math.round(performance.now() - startedMs);
    logger.info(result, "Returns sync finished for account");
    return result;
  };

  if (!(await acquireLease(db, accountId, RETURNS_STREAM, RETURNS_LEASE_TTL_SECONDS))) {
    return finish("skipped_lease_held");
  }

  let status: ReturnsSyncStatus = "failed";
  let leaseHeld = true;
  try {
    const client = deps.createClient(accountId);
    const windows = reportWindows(
      new Date(runStartedAt.getTime() - deps.lookbackDays * DAY_MS),
      runStartedAt,
      MFN_RETURNS_MAX_RANGE_DAYS,
    );

    let aborted = false;
    for (const reportType of [RETURNS_REPORT_TYPES.MFN, RETURNS_REPORT_TYPES.FBA]) {
      for (const window of windows) {
        if (deps.signal?.aborted) {
          aborted = true;
          break;
        }
        const rows = await withRetry(deps, reportType, () =>
          client.fetchReportRows({
            reportType,
            marketplaceIds: [deps.marketplaceId],
            dataStartTime: window.start.toISOString(),
            dataEndTime: window.end.toISOString(),
          }),
        );
        result.reports += 1;

        for (const row of rows) {
          await saveRawPayload(db, {
            sellerAccountId: accountId,
            source: `returns_report_${reportType}`,
            externalId: reportType,
            payload: row,
          });
        }
        if (reportType === RETURNS_REPORT_TYPES.MFN) {
          result.mfnRowsStored += rows.length;
        } else {
          const mapped = rows.map(mapFbaReturnRow);
          const valid = mapped.filter((input): input is OrderReturnInput => input !== null);
          result.fbaRowsSkipped += mapped.length - valid.length;
          result.fbaReturnsSaved += await saveOrderReturns(db, accountId, valid);
        }

        if (!(await renewLease(db, accountId, RETURNS_STREAM, RETURNS_LEASE_TTL_SECONDS))) {
          leaseHeld = false;
          throw new Error("Returns sync lease expired before the run finished");
        }
      }
      if (aborted) break;
    }

    if (aborted) {
      status = "aborted";
    } else {
      await markSyncSuccess(db, accountId, RETURNS_STREAM, runStartedAt);
      status = "success";
    }
  } catch (error: unknown) {
    logger.error({ accountId, error: errorMessage(error) }, "Returns sync failed");
    try {
      await markSyncFailure(db, accountId, RETURNS_STREAM, errorMessage(error));
    } catch (markError: unknown) {
      logger.error(
        { accountId, error: errorMessage(markError) },
        "Failed to record returns sync failure",
      );
    }
  } finally {
    if (leaseHeld) {
      try {
        await releaseLease(db, accountId, RETURNS_STREAM);
      } catch (releaseError: unknown) {
        logger.error(
          { accountId, error: errorMessage(releaseError) },
          "Failed to release returns lease",
        );
      }
    }
  }

  return finish(status);
}

/** Runs the returns sync for every seller account in turn. */
export async function syncAllAccountsReturns(deps: ReturnsSyncDeps): Promise<ReturnsSyncResult[]> {
  const accounts = await deps.db
    .select({ id: sellerAccounts.id })
    .from(sellerAccounts)
    .orderBy(sellerAccounts.createdAt);
  const results: ReturnsSyncResult[] = [];
  for (const account of accounts) {
    if (deps.signal?.aborted) break;
    results.push(await syncAccountReturns(deps, account.id));
  }
  return results;
}
