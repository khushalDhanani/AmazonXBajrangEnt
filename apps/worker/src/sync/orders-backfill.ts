import { createHash } from "node:crypto";
import {
  saveFinTransactions,
  saveOrder,
  saveOrders,
  saveRawPayload,
  type Database,
  type SaveOrdersItemResult,
} from "@amazonxbaj/db";
import { ORDERS_RAW_PAYLOAD_SOURCE, parseIstDay, type Order } from "@amazonxbaj/shared";
import {
  MFN_RETURNS_MAX_RANGE_DAYS,
  RETURNS_REPORT_TYPES,
  SpApiAuthError,
  type SearchOrdersParams,
  type SpApiClient,
} from "@amazonxbaj/spapi";
import { FINANCES_RAW_PAYLOAD_SOURCE } from "./finances-sync.js";
import { resolveAccountMarketplaceId } from "./account-marketplace.js";
import {
  ORDERS_INCLUDED_DATA,
  ORDERS_MAX_RESULTS_PER_PAGE,
  schemaFailureMessage,
  type WorkerLogger,
} from "./orders-sync.js";
import { reportWindows, saveReturnsReportRows } from "./returns-sync.js";

const DAY_MS = 24 * 60 * 60 * 1000;
/** searchOrders reference: createdBefore must be at least 2 minutes before the request time. */
const CREATED_BEFORE_MIN_AGE_MS = 2 * 60 * 1000;
/** Follow pagination to the end; an integer is required by searchAllOrderPages. */
const UNLIMITED_PAGES = Number.MAX_SAFE_INTEGER;

export type BackfillClient = Pick<
  SpApiClient,
  "searchAllOrderPages" | "getOrder" | "listOrderTransactions" | "fetchReportRows"
>;

export interface DateRange {
  start: Date;
  end: Date;
}

export type BackfillTarget =
  | { kind: "range"; range: DateRange; windowDays: number | null }
  | { kind: "order"; orderId: string };

export interface BackfillOptions {
  target: BackfillTarget;
  withFinance: boolean;
  /** Range the returns reports cover (the orders range, or an explicit one in order mode). */
  returnsRange: DateRange | null;
}

export interface BackfillPlan {
  /** searchOrders createdAfter/createdBefore windows (range mode); empty in order mode. */
  orderWindows: DateRange[];
  returnsWindows: DateRange[];
  /** Human-readable lines: which Amazon calls the run would make. */
  calls: string[];
}

/**
 * --from/--to as Asia/Kolkata days: from 00:00 IST on `from` to 00:00 IST on the day after `to`,
 * with the end clamped to 2 minutes before `now` (searchOrders createdBefore rule).
 */
export function istDayRange(from: string, to: string, now: Date): DateRange {
  const start = parseIstDay(from);
  const endOfTo = new Date(parseIstDay(to).getTime() + DAY_MS);
  if (endOfTo.getTime() <= start.getTime()) {
    throw new Error("--to must be the same day as --from or later");
  }
  const latest = new Date(now.getTime() - CREATED_BEFORE_MIN_AGE_MS);
  const end = endOfTo.getTime() > latest.getTime() ? latest : endOfTo;
  if (end.getTime() <= start.getTime()) {
    throw new Error("--from is too recent: createdBefore must be at least 2 minutes ago");
  }
  return { start, end };
}

/** Builds the call plan without contacting Amazon or writing to the database. */
export function planBackfill(options: BackfillOptions): BackfillPlan {
  const { target } = options;
  const orderWindows =
    target.kind === "order"
      ? []
      : target.windowDays === null
        ? [target.range]
        : reportWindows(target.range.start, target.range.end, target.windowDays);
  const returnsWindows = options.returnsRange
    ? reportWindows(
        options.returnsRange.start,
        options.returnsRange.end,
        MFN_RETURNS_MAX_RANGE_DAYS,
      )
    : [];

  const calls: string[] = [];
  if (target.kind === "order") {
    calls.push(`getOrder: 1 call (${target.orderId})`);
  } else {
    calls.push(
      `searchOrders: ${orderWindows.length} window(s), at least 1 call per window ` +
        `plus 1 per extra page of ${ORDERS_MAX_RESULTS_PER_PAGE} orders`,
    );
  }
  if (options.withFinance) {
    calls.push(
      target.kind === "order"
        ? "listTransactions: at least 1 call, plus 1 per extra page"
        : "listTransactions: at least 1 call per order found, plus 1 per extra page",
    );
  }
  if (returnsWindows.length > 0) {
    const reports = returnsWindows.length * Object.keys(RETURNS_REPORT_TYPES).length;
    calls.push(
      `returns reports: ${reports} report(s) (${returnsWindows.length} window(s) of at most ` +
        `${MFN_RETURNS_MAX_RANGE_DAYS} days x MFN and FBA); each is 1 createReport, ` +
        "1+ getReport polls, 1 getReportDocument and 1 document download",
    );
  }
  return { orderWindows, returnsWindows, calls };
}

export interface StateSnapshot {
  /** stream -> cursor_time ISO (or null), for every sync_state row of the account. */
  cursors: Record<string, string | null>;
  skuCostRows: number;
  /** SHA-256 over every sku_costs row of the account, ordered by id. */
  skuCostFingerprint: string;
}

/** Read-only snapshot of the sync cursors and sku_costs for before/after comparison. */
export async function snapshotState(db: Database, accountId: string): Promise<StateSnapshot> {
  const cursorRows = await db.query.syncState.findMany({
    columns: { stream: true, cursorTime: true },
    where: (t, { eq }) => eq(t.sellerAccountId, accountId),
    orderBy: (t, { asc }) => asc(t.stream),
  });
  const skuRows = await db.query.skuCosts.findMany({
    where: (t, { eq }) => eq(t.sellerAccountId, accountId),
    orderBy: (t, { asc }) => asc(t.id),
  });
  const hash = createHash("sha256");
  for (const row of skuRows) {
    hash
      .update(
        JSON.stringify(row, (_key, value: unknown) =>
          typeof value === "bigint" ? value.toString() : value,
        ),
      )
      .update("\n");
  }
  return {
    cursors: Object.fromEntries(
      cursorRows.map((r) => [r.stream, r.cursorTime?.toISOString() ?? null]),
    ),
    skuCostRows: skuRows.length,
    skuCostFingerprint: hash.digest("hex"),
  };
}

export const LOCAL_BACKFILL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export interface BackfillDatabaseTarget {
  host: string;
  database: string;
  isLocal: boolean;
}

/**
 * Allows localhost databases by default and requires `--allow-remote-db` before targeting any
 * remote PostgreSQL host. Returns host/database metadata without credentials.
 */
export function assertBackfillDatabaseAllowed(
  connectionString: string,
  allowRemoteDb: boolean,
): BackfillDatabaseTarget {
  let parsed: URL;
  try {
    parsed = new URL(connectionString);
  } catch {
    throw new Error("DATABASE_URL must be a valid URL");
  }
  const host = parsed.hostname.toLowerCase();
  if (!host) {
    throw new Error("DATABASE_URL is missing a hostname");
  }
  const isLocal = LOCAL_BACKFILL_HOSTS.has(host);
  if (!isLocal && !allowRemoteDb) {
    throw new Error(
      `orders:backfill targets localhost by default (got host "${host}"); pass --allow-remote-db to run against a remote database`,
    );
  }
  const database = parsed.pathname.replace(/^\/+/, "") || "(default)";
  return { host, database, isLocal };
}

export interface BackfillResult {
  /** false when any page, order, finance or returns step failed or the run stopped early. */
  complete: boolean;
  /** Why the run is not complete; empty when complete. */
  problems: string[];
  orders: { found: number; saved: number; updated: number; unchanged: number; failed: number };
  finance: { ordersChecked: number; ordersWithTransactions: number; transactionsSaved: number };
  returns: { reports: number; returnsSaved: number; rowsSkipped: number };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Manual backfill for one seller account. Reuses the orders sync save path (raw payload, then
 * saveOrder), the finances save path and the returns save path. Never reads or writes sync_state
 * leases or cursors. "saved" = new order row; "updated" = existing order with a new raw payload;
 * "unchanged" = the identical payload was already stored, or the stored order is newer.
 */
export async function runBackfill(
  deps: { db: Database; client: BackfillClient; logger: WorkerLogger; marketplaceId?: string },
  accountId: string,
  options: BackfillOptions,
): Promise<BackfillResult> {
  const { db, client, logger } = deps;
  const marketplaceId = await resolveAccountMarketplaceId(
    db,
    accountId,
    undefined,
    deps.marketplaceId,
  );
  const plan = planBackfill(options);
  const result: BackfillResult = {
    complete: true,
    problems: [],
    orders: { found: 0, saved: 0, updated: 0, unchanged: 0, failed: 0 },
    finance: { ordersChecked: 0, ordersWithTransactions: 0, transactionsSaved: 0 },
    returns: { reports: 0, returnsSaved: 0, rowsSkipped: 0 },
  };
  const fail = (problem: string): void => {
    result.complete = false;
    result.problems.push(problem);
    logger.error({ accountId, problem }, "Backfill step failed");
  };
  const savedOrderIds = new Set<string>();

  const recordSavedOutcome = (order: Order, saved: SaveOrdersItemResult): void => {
    if (saved.created) result.orders.saved += 1;
    else if (saved.rawPayload?.inserted && saved.saved) result.orders.updated += 1;
    else result.orders.unchanged += 1;
    savedOrderIds.add(order.orderId);
  };

  const saveBatch = async (batch: readonly Order[], requestId?: string | null): Promise<void> => {
    if (batch.length === 0) return;
    result.orders.found += batch.length;
    try {
      const savedRows = await saveOrders(
        db,
        accountId,
        batch.map((order) => ({ order, requestId: requestId ?? null })),
        { rawPayloadSource: ORDERS_RAW_PAYLOAD_SOURCE },
      );
      for (let i = 0; i < batch.length; i += 1) {
        const order = batch[i];
        const saved = savedRows[i];
        if (!order || !saved) continue;
        recordSavedOutcome(order, saved);
      }
      return;
    } catch (error: unknown) {
      logger.warn(
        { accountId, orders: batch.length, error: errorMessage(error) },
        "Batch save failed; retrying the orders one by one",
      );
      // Fall back per order so one bad payload does not drop valid orders on the same page.
    }
    for (const order of batch) {
      try {
        const saved = await saveOrder(db, accountId, order, {
          rawPayload: { source: ORDERS_RAW_PAYLOAD_SOURCE, requestId: requestId ?? null },
        });
        recordSavedOutcome(order, saved);
      } catch (error: unknown) {
        result.orders.failed += 1;
        fail(`order ${order.orderId} failed to save: ${errorMessage(error)}`);
      }
    }
  };

  try {
    if (options.target.kind === "order") {
      try {
        await saveBatch([
          await client.getOrder(options.target.orderId, {
            includedData: [...ORDERS_INCLUDED_DATA],
          }),
        ]);
      } catch (error: unknown) {
        if (error instanceof SpApiAuthError) throw error;
        fail(`getOrder ${options.target.orderId} failed: ${errorMessage(error)}`);
      }
    } else {
      for (const window of plan.orderWindows) {
        const params: SearchOrdersParams = {
          marketplaceIds: [marketplaceId],
          createdAfter: window.start.toISOString(),
          createdBefore: window.end.toISOString(),
          includedData: [...ORDERS_INCLUDED_DATA],
          maxResultsPerPage: ORDERS_MAX_RESULTS_PER_PAGE,
        };
        let pages = 0;
        try {
          for await (const page of client.searchAllOrderPages(params, {
            maxPages: UNLIMITED_PAGES,
          })) {
            pages += 1;
            await saveBatch(page.orders, page.requestId);
            // Orders that failed schema validation are reported, never dropped silently.
            for (const invalid of page.invalidOrders) {
              result.orders.found += 1;
              result.orders.failed += 1;
              fail(
                `${invalid.orderId ?? `order at page position ${invalid.index}`}: ` +
                  schemaFailureMessage(invalid.issues),
              );
            }
          }
        } catch (error: unknown) {
          if (error instanceof SpApiAuthError) throw error;
          fail(
            `searchOrders window ${params.createdAfter}..${params.createdBefore} stopped at ` +
              `page ${pages + 1}: ${errorMessage(error)}`,
          );
        }
      }
    }

    if (options.withFinance) {
      for (const amazonOrderId of savedOrderIds) {
        result.finance.ordersChecked += 1;
        try {
          const transactions = await client.listOrderTransactions(amazonOrderId, { marketplaceId });
          if (transactions.length === 0) continue;
          result.finance.ordersWithTransactions += 1;
          for (const tx of transactions) {
            await saveRawPayload(db, {
              sellerAccountId: accountId,
              source: FINANCES_RAW_PAYLOAD_SOURCE,
              externalId: tx.transactionId?.trim() || amazonOrderId,
              payload: tx,
            });
          }
          result.finance.transactionsSaved += await saveFinTransactions(
            db,
            accountId,
            transactions,
            { amazonOrderId },
          );
        } catch (error: unknown) {
          if (error instanceof SpApiAuthError) throw error;
          fail(`finances for ${amazonOrderId} failed: ${errorMessage(error)}`);
        }
      }
    }

    for (const reportType of [RETURNS_REPORT_TYPES.MFN, RETURNS_REPORT_TYPES.FBA]) {
      for (const window of plan.returnsWindows) {
        try {
          const rows = await client.fetchReportRows({
            reportType,
            marketplaceIds: [marketplaceId],
            dataStartTime: window.start.toISOString(),
            dataEndTime: window.end.toISOString(),
          });
          result.returns.reports += 1;
          const saved = await saveReturnsReportRows(db, accountId, reportType, rows);
          result.returns.returnsSaved += saved.returnsSaved;
          result.returns.rowsSkipped += saved.rowsSkipped;
        } catch (error: unknown) {
          if (error instanceof SpApiAuthError) throw error;
          fail(
            `${reportType} ${window.start.toISOString()}..${window.end.toISOString()} failed: ` +
              errorMessage(error),
          );
        }
      }
    }
  } catch (error: unknown) {
    fail(`stopped: ${errorMessage(error)}`);
  }

  return result;
}
