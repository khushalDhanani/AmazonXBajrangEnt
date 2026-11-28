import {
  acquireLease,
  markSyncFailure,
  markSyncSuccess,
  releaseLease,
  renewLease,
  saveOrderReturns,
  saveRawPayload,
  sellerAccounts,
  toMinorUnits,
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
import { resolveAccountMarketplaceId } from "./account-marketplace.js";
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
  createClient: (sellerAccountId: string, marketplaceId?: string) => ReturnsClient;
  logger: WorkerLogger;
  /** Optional fallback when seller_accounts.marketplace_id is absent (unused when set in DB). */
  marketplaceId?: string;
  lookbackDays: number;
  now?: () => Date;
  signal?: AbortSignal;
  /** Attempts per report request; HTTP 429/5xx backoff already happens inside each attempt. */
  maxAttempts?: number;
  /** First retry delay, doubled for each further attempt. */
  retryDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export type ReturnsSyncStatus =
  "success" | "partially_failed" | "failed" | "aborted" | "skipped_lease_held";

export interface ReturnsSyncResult {
  accountId: string;
  status: ReturnsSyncStatus;
  reports: number;
  /** Return events upserted into order_returns (MFN and FBA). */
  returnsSaved: number;
  /** Rows without an order ID, SKU or return-event identifier (still stored raw). */
  rowsSkipped: number;
  /** Report types that failed this run (the others still saved their data). */
  failedReports: string[];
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

const MONTHS: Record<string, string> = {
  Jan: "01",
  Feb: "02",
  Mar: "03",
  Apr: "04",
  May: "05",
  Jun: "06",
  Jul: "07",
  Aug: "08",
  Sep: "09",
  Oct: "10",
  Nov: "11",
  Dec: "12",
};

/**
 * MFN report dates look like "26-Nov-2026" with no time or zone (seen in real reports; the
 * format is not documented). Stored as that calendar day at 00:00 Asia/Kolkata; anything else
 * becomes null and the raw row keeps the original text.
 */
export function parseMfnReportDate(value: string | null): Date | null {
  const match = value ? /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(value) : null;
  const month = match?.[2] ? MONTHS[match[2]] : undefined;
  if (!match || !month) return null;
  const iso = `${match[3]}-${month}-${match[1]}`;
  const date = new Date(`${iso}T00:00:00+05:30`);
  // Reject impossible days such as 31-Feb (Date would roll them over).
  return new Date(date.getTime() + 5.5 * 3600_000).toISOString().startsWith(iso) ? date : null;
}

function amountMinor(amount: string | null, currency: string | null): bigint | null {
  if (!amount || !currency) return null;
  try {
    return toMinorUnits(amount, currency);
  } catch {
    return null;
  }
}

/**
 * Maps one MFN returns row of GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE. Header names are the
 * documented display names, confirmed against real report files. Returns null when a row lacks
 * the order ID, SKU or a return-event identifier (RMA ID, or order item + request date).
 */
export function mapMfnReturnRow(row: ReportRow): OrderReturnInput | null {
  const amazonOrderId = text(row, "Order ID");
  const sku = text(row, "Merchant SKU");
  const rmaId = text(row, "Amazon RMA ID");
  const requestDate = text(row, "Return request date");
  const eventBasis = text(row, "Order Item ID") ?? sku;
  const returnEventId =
    rmaId ?? (requestDate && eventBasis ? `${eventBasis}@${requestDate}` : null);
  if (!amazonOrderId || !sku || !returnEventId) return null;

  const quantityText = text(row, "Return quantity");
  const currency = text(row, "Currency code");
  const refundAmountMinor = amountMinor(text(row, "Refunded Amount"), currency);
  return {
    fulfillmentType: "MFN",
    amazonOrderId,
    sku,
    asin: text(row, "ASIN"),
    returnEventId,
    returnDate: parseMfnReportDate(requestDate),
    quantity: quantityText && /^\d+$/.test(quantityText) ? Number(quantityText) : null,
    reason: text(row, "Return Reason"),
    status: text(row, "Return request status"),
    resolution: text(row, "Resolution"),
    rmaId,
    refundAmountMinor,
    currency: refundAmountMinor === null ? null : currency,
    reportType: RETURNS_REPORT_TYPES.MFN,
  };
}

/**
 * Maps one FBA customer returns row using the documented column keys of
 * GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA. The report has no RMA ID, refund amount or
 * resolution, so those stay null. Returns null when a row lacks the order ID, SKU or any
 * return-event identifier.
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
    resolution: null,
    rmaId: null,
    refundAmountMinor: null,
    currency: null,
    reportType: RETURNS_REPORT_TYPES.FBA,
  };
}

/** Maps a returns report row by report type. */
export function mapReturnRow(reportType: string, row: ReportRow): OrderReturnInput | null {
  return reportType === RETURNS_REPORT_TYPES.MFN ? mapMfnReturnRow(row) : mapFbaReturnRow(row);
}

/**
 * Saves every returns report row raw, then upserts the mappable return events. Rows without an
 * order ID, SKU or return-event identifier are counted as skipped (they stay stored raw).
 */
export async function saveReturnsReportRows(
  db: Database,
  accountId: string,
  reportType: string,
  rows: ReportRow[],
): Promise<{ returnsSaved: number; rowsSkipped: number }> {
  for (const row of rows) {
    await saveRawPayload(db, {
      sellerAccountId: accountId,
      source: `returns_report_${reportType}`,
      externalId: reportType,
      payload: row,
    });
  }
  const mapped = rows.map((row) => mapReturnRow(reportType, row));
  const valid = mapped.filter((input): input is OrderReturnInput => input !== null);
  return {
    returnsSaved: await saveOrderReturns(db, accountId, valid),
    rowsSkipped: mapped.length - valid.length,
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
 * days), saving every row raw and upserting the mapped return events.
 */
export async function syncAccountReturns(
  deps: ReturnsSyncDeps,
  accountId: string,
  accountMarketplaceId?: string,
): Promise<ReturnsSyncResult> {
  const { db, logger } = deps;
  const startedMs = performance.now();
  const runStartedAt = (deps.now ?? (() => new Date()))();
  const result: ReturnsSyncResult = {
    accountId,
    status: "failed",
    reports: 0,
    returnsSaved: 0,
    rowsSkipped: 0,
    failedReports: [],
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
    const marketplaceId = await resolveAccountMarketplaceId(
      db,
      accountId,
      accountMarketplaceId,
      deps.marketplaceId,
    );
    const client = deps.createClient(accountId, marketplaceId);
    const windows = reportWindows(
      new Date(runStartedAt.getTime() - deps.lookbackDays * DAY_MS),
      runStartedAt,
      MFN_RETURNS_MAX_RANGE_DAYS,
    );

    let aborted = false;
    const failures: string[] = [];
    for (const reportType of [RETURNS_REPORT_TYPES.MFN, RETURNS_REPORT_TYPES.FBA]) {
      // Each report type succeeds or fails on its own, so a CANCELLED FBA report never
      // discards MFN data. Authentication errors stop the whole run.
      try {
        for (const window of windows) {
          if (deps.signal?.aborted) {
            aborted = true;
            break;
          }
          const rows = await withRetry(deps, reportType, () =>
            client.fetchReportRows({
              reportType,
              marketplaceIds: [marketplaceId],
              dataStartTime: window.start.toISOString(),
              dataEndTime: window.end.toISOString(),
            }),
          );
          result.reports += 1;

          const saved = await saveReturnsReportRows(db, accountId, reportType, rows);
          result.rowsSkipped += saved.rowsSkipped;
          result.returnsSaved += saved.returnsSaved;

          if (!(await renewLease(db, accountId, RETURNS_STREAM, RETURNS_LEASE_TTL_SECONDS))) {
            leaseHeld = false;
            throw new Error("Returns sync lease expired before the run finished");
          }
        }
      } catch (error: unknown) {
        if (error instanceof SpApiAuthError || !leaseHeld) throw error;
        failures.push(`${reportType}: ${errorMessage(error)}`);
        result.failedReports.push(reportType);
        logger.error(
          { accountId, reportType, error: errorMessage(error) },
          "Returns report failed",
        );
      }
      if (aborted) break;
    }

    if (aborted) {
      status = "aborted";
    } else if (failures.length > 0) {
      await markSyncFailure(db, accountId, RETURNS_STREAM, failures.join("; "));
      status = failures.length === 2 ? "failed" : "partially_failed";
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
    .select({ id: sellerAccounts.id, marketplaceId: sellerAccounts.marketplaceId })
    .from(sellerAccounts)
    .orderBy(sellerAccounts.createdAt);
  const results: ReturnsSyncResult[] = [];
  for (const account of accounts) {
    if (deps.signal?.aborted) break;
    results.push(await syncAccountReturns(deps, account.id, account.marketplaceId));
  }
  return results;
}
