import {
  acquireLease,
  advanceSyncCursor,
  finishReportRun,
  markSyncFailure,
  markSyncSuccess,
  readSyncCursor,
  releaseLease,
  renewLease,
  saveFbaReportRows,
  saveRawReportFile,
  sellerAccounts,
  setReportRunAmazonId,
  startReportRun,
  upsertReturnsMfn,
  type Database,
  type ReturnsMfnInput,
  type SyncStream,
} from "@amazonxbaj/db";
import {
  FBA_RETURNS_REPORT_TYPES,
  MFN_RETURNS_MAX_RANGE_DAYS,
  parseTabDelimitedReport,
  RETURNS_REPORT_TYPES,
  SpApiAuthError,
  type ReportRow,
  type SpApiClient,
} from "@amazonxbaj/spapi";
import { resolveAccountMarketplaceId } from "../account-marketplace.js";
import type { WorkerLogger } from "../orders-sync.js";
import { reportWindows, saveReturnsReportRows } from "../returns-sync.js";
import { dedupeMfnRows, parseMfnReturnRow } from "./parsers.js";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Long enough for one report polled for about 30 minutes; renewed after every window. */
const LEASE_TTL_SECONDS = 60 * 60;

export type ReturnsReportsClient = Pick<SpApiClient, "downloadReport">;

export interface ReturnsReportsDeps {
  db: Database;
  createClient: (sellerAccountId: string, marketplaceId?: string) => ReturnsReportsClient;
  logger: WorkerLogger;
  /** Optional fallback when seller_accounts.marketplace_id is absent. */
  marketplaceId?: string;
  reportTypes: readonly string[];
  /** Days before the high-water mark each run re-requests (late status changes). */
  overlapDays: number;
  /** How far back a report type with no high-water mark starts. */
  initialLookbackDays: number;
  /** Explicit range (backfill) instead of high-water mark to now. */
  range?: { from: Date; to: Date };
  /** Request and parse, but write nothing (no report_runs, files, rows or cursors). */
  dryRun?: boolean;
  forcedCharset?: string;
  now?: () => Date;
  signal?: AbortSignal;
}

export type ReportTypeOutcome = "ok" | "not_done" | "failed" | "skipped_lease_held" | "aborted";

export interface ReportTypeResult {
  reportType: string;
  outcome: ReportTypeOutcome;
  windows: number;
  rowsParsed: number;
  rowsUpserted: number;
  rowsSkipped: number;
  /** Amazon statuses other than DONE, and errors, per window. */
  problems: string[];
}

export interface ReturnsReportsResult {
  accountId: string;
  dryRun: boolean;
  reportTypes: ReportTypeResult[];
}

/** The per-report-type high-water mark stream. */
export function reportStream(reportType: string): SyncStream {
  return `returns_report:${reportType}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Stores one DONE report's rows: MFN flat-file rows into returns_mfn, FBA rows raw into
 * fba_report_rows, and (as before) the MFN and FBA customer returns into raw_payloads and
 * order_returns for the dashboard. Other report types (XML, CSV) keep only the raw file.
 */
async function storeRows(
  db: Database,
  accountId: string,
  reportRunId: string,
  reportType: string,
  rows: ReportRow[],
  mfnRows: ReturnsMfnInput[],
): Promise<number> {
  let upserted = 0;
  if (reportType === RETURNS_REPORT_TYPES.MFN) {
    upserted += await upsertReturnsMfn(db, accountId, reportRunId, mfnRows);
  }
  if (isFbaReport(reportType)) {
    upserted += await saveFbaReportRows(db, accountId, reportRunId, reportType, rows);
  }
  if (reportType === RETURNS_REPORT_TYPES.MFN || reportType === RETURNS_REPORT_TYPES.FBA) {
    await saveReturnsReportRows(db, accountId, reportType, rows);
  }
  return upserted;
}

function isFbaReport(reportType: string): boolean {
  return (FBA_RETURNS_REPORT_TYPES as readonly string[]).includes(reportType);
}

/** Tab-delimited report types parsed into rows; the rest are stored as raw files only. */
function isTabDelimited(reportType: string): boolean {
  return reportType === RETURNS_REPORT_TYPES.MFN || isFbaReport(reportType);
}

async function runReportType(
  deps: ReturnsReportsDeps,
  client: ReturnsReportsClient,
  accountId: string,
  marketplaceId: string,
  reportType: string,
): Promise<ReportTypeResult> {
  const { db, logger } = deps;
  const dryRun = deps.dryRun ?? false;
  const result: ReportTypeResult = {
    reportType,
    outcome: "ok",
    windows: 0,
    rowsParsed: 0,
    rowsUpserted: 0,
    rowsSkipped: 0,
    problems: [],
  };
  const stream = reportStream(reportType);
  const now = (deps.now ?? (() => new Date()))();

  let cursor: Date | null;
  if (dryRun) {
    cursor = await readSyncCursor(db, accountId, stream);
  } else {
    const lease = await acquireLease(db, accountId, stream, LEASE_TTL_SECONDS);
    if (!lease) return { ...result, outcome: "skipped_lease_held" };
    cursor = lease.cursorTime;
  }

  try {
    const start =
      deps.range?.from ??
      (cursor
        ? new Date(cursor.getTime() - deps.overlapDays * DAY_MS)
        : new Date(now.getTime() - deps.initialLookbackDays * DAY_MS));
    const end = deps.range?.to ?? now;

    for (const window of reportWindows(start, end, MFN_RETURNS_MAX_RANGE_DAYS)) {
      if (deps.signal?.aborted) {
        result.outcome = "aborted";
        break;
      }
      result.windows += 1;
      const request = {
        reportType,
        marketplaceIds: [marketplaceId],
        dataStartTime: window.start.toISOString(),
        dataEndTime: window.end.toISOString(),
      };
      const runId = dryRun
        ? null
        : await startReportRun(db, {
            sellerAccountId: accountId,
            reportType,
            windowStart: window.start,
            windowEnd: window.end,
          });

      let download;
      try {
        download = await client.downloadReport(request, {
          onCreated: runId ? (reportId) => setReportRunAmazonId(db, runId, reportId) : undefined,
          forcedCharset: deps.forcedCharset,
        });
      } catch (error: unknown) {
        if (runId)
          await finishReportRun(db, runId, { status: "FAILED", error: errorMessage(error) });
        if (error instanceof SpApiAuthError) throw error;
        result.outcome = "failed";
        result.problems.push(`${window.start.toISOString()}: ${errorMessage(error)}`);
        break;
      }

      if (download.outcome !== "DONE") {
        // CANCELLED, FATAL, any undocumented status, or still in progress: recorded, not a
        // crash. The cursor stays, so the window is requested again next run.
        const status = download.outcome === "TIMED_OUT" ? "TIMED_OUT" : download.status;
        if (runId) await finishReportRun(db, runId, { status });
        logger.warn(
          { accountId, reportType, reportId: download.reportId, status },
          "Report not DONE",
        );
        result.outcome = "not_done";
        result.problems.push(`${window.start.toISOString()}: ${status}`);
        break;
      }

      const rows = isTabDelimited(reportType) ? parseTabDelimitedReport(download.text) : [];
      const parsedMfnRows: ReturnsMfnInput[] = [];
      if (reportType === RETURNS_REPORT_TYPES.MFN) {
        for (const row of rows) {
          const parsed = parseMfnReturnRow(row);
          if (parsed.ok) parsedMfnRows.push(parsed.row);
          else result.rowsSkipped += 1;
        }
      }
      const { rows: mfnRows, conflicts } = dedupeMfnRows(parsedMfnRows);
      result.rowsSkipped += conflicts.length;
      for (const conflict of conflicts) {
        logger.warn(
          { accountId, reportType, orderId: conflict.orderId, amazonRmaId: conflict.amazonRmaId },
          "Two RMAs share one returns_mfn key; only the later row is stored in returns_mfn",
        );
        result.problems.push(
          `${window.start.toISOString()}: order ${conflict.orderId} item ${conflict.orderItemId} has RMA ${conflict.amazonRmaId ?? "(none)"} and another RMA on the same request date; only the later row is in returns_mfn`,
        );
      }
      result.rowsParsed += rows.length;

      if (runId) {
        await saveRawReportFile(db, {
          sellerAccountId: accountId,
          reportRunId: runId,
          reportType,
          documentId: download.documentId,
          compression: download.compression,
          charset: download.charset,
          content: download.bytes,
        });
        const upserted = await storeRows(db, accountId, runId, reportType, rows, mfnRows);
        result.rowsUpserted += upserted;
        await finishReportRun(db, runId, {
          status: "DONE",
          documentId: download.documentId,
          rowsParsed: rows.length,
          rowsUpserted: upserted,
        });
        await advanceSyncCursor(db, accountId, stream, window.end);
        if (!(await renewLease(db, accountId, stream, LEASE_TTL_SECONDS))) {
          throw new Error(`Lease for ${reportType} expired before the run finished`);
        }
      }
    }

    if (!dryRun && result.outcome === "ok") {
      // A backfill of an older range must not move the high-water mark backwards.
      const highWater = Math.max(end.getTime(), cursor?.getTime() ?? 0);
      await markSyncSuccess(db, accountId, stream, new Date(highWater));
    } else if (!dryRun && result.outcome !== "aborted") {
      await markSyncFailure(db, accountId, stream, result.problems.join("; "));
    }
  } finally {
    if (!dryRun) await releaseLease(db, accountId, stream);
  }
  return result;
}

/**
 * Ingests the configured returns reports for one seller account: per report type, from its
 * high-water mark minus the overlap (or the explicit range) to now, in windows of at most 60
 * days. Each window is one report_runs row; the cursor moves only after a window is stored.
 * Report types are independent: one that fails or is not DONE never stops the others.
 */
export async function syncAccountReturnsReports(
  deps: ReturnsReportsDeps,
  accountId: string,
  accountMarketplaceId?: string,
): Promise<ReturnsReportsResult> {
  const marketplaceId = await resolveAccountMarketplaceId(
    deps.db,
    accountId,
    accountMarketplaceId,
    deps.marketplaceId,
  );
  const client = deps.createClient(accountId, marketplaceId);
  const reportTypes: ReportTypeResult[] = [];
  for (const reportType of deps.reportTypes) {
    if (deps.signal?.aborted) break;
    try {
      reportTypes.push(await runReportType(deps, client, accountId, marketplaceId, reportType));
    } catch (error: unknown) {
      if (error instanceof SpApiAuthError) throw error;
      deps.logger.error(
        { accountId, reportType, error: errorMessage(error) },
        "Returns report failed",
      );
      reportTypes.push({
        reportType,
        outcome: "failed",
        windows: 0,
        rowsParsed: 0,
        rowsUpserted: 0,
        rowsSkipped: 0,
        problems: [errorMessage(error)],
      });
    }
  }
  const result = { accountId, dryRun: deps.dryRun ?? false, reportTypes };
  deps.logger.info(result, "Returns reports finished for account");
  return result;
}

/** Runs the returns report ingestion for every seller account in turn. */
export async function syncAllAccountsReturnsReports(
  deps: ReturnsReportsDeps,
): Promise<ReturnsReportsResult[]> {
  const accounts = await deps.db
    .select({ id: sellerAccounts.id, marketplaceId: sellerAccounts.marketplaceId })
    .from(sellerAccounts)
    .orderBy(sellerAccounts.createdAt);
  const results: ReturnsReportsResult[] = [];
  for (const account of accounts) {
    if (deps.signal?.aborted) break;
    results.push(await syncAccountReturnsReports(deps, account.id, account.marketplaceId));
  }
  return results;
}
