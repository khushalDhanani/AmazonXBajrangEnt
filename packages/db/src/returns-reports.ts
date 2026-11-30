import { createHash } from "node:crypto";
import { eq, getTableColumns, sql } from "drizzle-orm";
import type { Database } from "./db.ts";
import { canonicalJson } from "./redact.ts";
import { fbaReportRows, rawReportFiles, reportRuns, returnsMfn } from "./schema.ts";

/** A returns_mfn row as parsed from the report (keys and run filled in by the upsert). */
export type ReturnsMfnInput = Omit<
  typeof returnsMfn.$inferInsert,
  "id" | "sellerAccountId" | "reportRunId" | "createdAt" | "updatedAt"
>;

const BATCH_SIZE = 500;

const MFN_KEY_COLUMNS = new Set([
  "id",
  "sellerAccountId",
  "orderId",
  "orderItemId",
  "returnRequestDate",
  "amazonRmaId",
  "createdAt",
]);

/** On conflict: every non-key column takes the new report's value. */
const MFN_UPDATE_SET = Object.fromEntries(
  Object.entries(getTableColumns(returnsMfn))
    .filter(([key]) => !MFN_KEY_COLUMNS.has(key))
    .map(([key, column]) => [
      key,
      key === "updatedAt" ? sql`now()` : sql.raw(`excluded."${column.name}"`),
    ]),
);

/** Records a report request before it is made; status starts as REQUESTED. */
export async function startReportRun(
  db: Database,
  input: { sellerAccountId: string; reportType: string; windowStart: Date; windowEnd: Date },
): Promise<string> {
  const [row] = await db
    .insert(reportRuns)
    .values({ ...input, status: "REQUESTED" })
    .returning({ id: reportRuns.id });
  if (!row) throw new Error("Failed to record the report run");
  return row.id;
}

/** Stores Amazon's reportId as soon as createReport returns it. */
export async function setReportRunAmazonId(
  db: Database,
  reportRunId: string,
  amazonReportId: string,
): Promise<void> {
  await db
    .update(reportRuns)
    .set({ amazonReportId, status: "IN_QUEUE", updatedAt: new Date() })
    .where(eq(reportRuns.id, reportRunId));
}

/** Records how a report run ended (Amazon's status, or TIMED_OUT / FAILED). */
export async function finishReportRun(
  db: Database,
  reportRunId: string,
  outcome: {
    status: string;
    documentId?: string | null;
    error?: string | null;
    rowsParsed?: number | null;
    rowsUpserted?: number | null;
  },
): Promise<void> {
  const now = new Date();
  await db
    .update(reportRuns)
    .set({
      status: outcome.status,
      documentId: outcome.documentId ?? null,
      error: outcome.error ?? null,
      rowsParsed: outcome.rowsParsed ?? null,
      rowsUpserted: outcome.rowsUpserted ?? null,
      finishedAt: now,
      updatedAt: now,
    })
    .where(eq(reportRuns.id, reportRunId));
}

/** Keeps the downloaded document bytes (before decompression) for re-parsing. */
export async function saveRawReportFile(
  db: Database,
  input: {
    sellerAccountId: string;
    reportRunId: string;
    reportType: string;
    documentId: string;
    compression: string | null;
    charset: string;
    content: Uint8Array;
  },
): Promise<void> {
  const content = Buffer.from(input.content);
  await db
    .insert(rawReportFiles)
    .values({
      ...input,
      content,
      byteSize: content.byteLength,
      sha256: createHash("sha256").update(content).digest("hex"),
    })
    .onConflictDoNothing({ target: rawReportFiles.reportRunId });
}

/**
 * Upserts MFN returns by (seller, order, order item, return request date, Amazon RMA ID); rows
 * without an RMA ID share one key (NULLS NOT DISTINCT). The latest report wins: Amazon reports
 * always carry the current state, even for an old window.
 */
export async function upsertReturnsMfn(
  db: Database,
  sellerAccountId: string,
  reportRunId: string,
  rows: readonly ReturnsMfnInput[],
): Promise<number> {
  let upserted = 0;
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const chunk = rows.slice(i, i + BATCH_SIZE);
    const saved = await db
      .insert(returnsMfn)
      .values(chunk.map((row) => ({ ...row, sellerAccountId, reportRunId })))
      .onConflictDoUpdate({
        target: [
          returnsMfn.sellerAccountId,
          returnsMfn.orderId,
          returnsMfn.orderItemId,
          returnsMfn.returnRequestDate,
          returnsMfn.amazonRmaId,
        ],
        set: MFN_UPDATE_SET,
      })
      .returning({ id: returnsMfn.id });
    upserted += saved.length;
  }
  return upserted;
}

/** Stores FBA report rows raw, once per distinct row content per report type. */
export async function saveFbaReportRows(
  db: Database,
  sellerAccountId: string,
  reportRunId: string,
  reportType: string,
  rows: readonly Record<string, string>[],
): Promise<number> {
  let inserted = 0;
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const chunk = rows.slice(i, i + BATCH_SIZE);
    const saved = await db
      .insert(fbaReportRows)
      .values(
        chunk.map((row) => ({
          sellerAccountId,
          reportRunId,
          reportType,
          row,
          rowHash: createHash("sha256").update(canonicalJson(row)).digest("hex"),
        })),
      )
      .onConflictDoNothing({
        target: [fbaReportRows.sellerAccountId, fbaReportRows.reportType, fbaReportRows.rowHash],
      })
      .returning({ id: fbaReportRows.id });
    inserted += saved.length;
  }
  return inserted;
}

/** Distinct values of the free-text MFN return fields, with row counts. */
export async function listReturnsMfnDistinctValues(
  db: Database,
  sellerAccountId: string,
): Promise<{ field: string; value: string | null; rows: number }[]> {
  const result = await db.execute<{ field: string; value: string | null; rows: string }>(
    sql`SELECT field, value, rows FROM returns_mfn_distinct_values WHERE seller_account_id = ${sellerAccountId} ORDER BY field, value`,
  );
  return result.rows.map((row) => ({ field: row.field, value: row.value, rows: Number(row.rows) }));
}
