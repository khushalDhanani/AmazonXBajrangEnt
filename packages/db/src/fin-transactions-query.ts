import { IST_OFFSET_MS } from "@amazonxbaj/shared";
import { and, asc, desc, eq, gte, ilike, inArray, lt, or, type SQL } from "drizzle-orm";
import type { Database } from "./db.ts";
import { finBreakdownLines, finTransactions } from "./schema.ts";

export type FinancialTransactionSort = "posted_desc" | "posted_asc" | "amount_desc" | "amount_asc";

export interface ListFinancialTransactionsQuery {
  sellerAccountId: string;
  q?: string;
  type?: string;
  status?: string;
  from?: string;
  to?: string;
  sort?: FinancialTransactionSort;
  page?: number;
  size?: number;
}

export interface FinancialTransactionRow {
  id: string;
  transactionId: string;
  amazonOrderId: string | null;
  settlementId: string | null;
  settlementIdentifierType: "SETTLEMENT_ID" | "FINANCIAL_EVENT_GROUP_ID" | null;
  transactionType: string;
  transactionStatus: string | null;
  description: string | null;
  postedDate: Date;
  totalAmountMinor: bigint;
  currency: string;
}

export interface FinancialTransactionsAggregates {
  totalCount: number;
  releasedCount: number;
  deferredCount: number;
  currency: string | null;
  netAmountMinor: bigint | null;
  creditsAmountMinor: bigint | null;
  deductionsAmountMinor: bigint | null;
}

export interface ListFinancialTransactionsResult {
  rows: FinancialTransactionRow[];
  total: number;
  aggregates: FinancialTransactionsAggregates;
  availableTypes: string[];
  availableStatuses: string[];
}

export interface FinancialTransactionBreakdownLine {
  id: string;
  parentId: string | null;
  breakdownType: string;
  path: string;
  sku: string | null;
  asin: string | null;
  amountMinor: bigint;
  currency: string;
}

export interface FinancialTransactionDetail {
  transaction: FinancialTransactionRow;
  breakdowns: FinancialTransactionBreakdownLine[];
}

interface RelatedIdentifierEntry {
  relatedIdentifierName?: unknown;
  relatedIdentifierValue?: unknown;
}

function extractSettlementRef(relatedIdentifiers: unknown): {
  settlementId: string;
  settlementIdentifierType: "SETTLEMENT_ID" | "FINANCIAL_EVENT_GROUP_ID";
} | null {
  if (!Array.isArray(relatedIdentifiers)) return null;
  for (const entry of relatedIdentifiers as RelatedIdentifierEntry[]) {
    const name =
      typeof entry?.relatedIdentifierName === "string" ? entry.relatedIdentifierName.trim() : "";
    const value =
      typeof entry?.relatedIdentifierValue === "string" ? entry.relatedIdentifierValue.trim() : "";
    if (!value) continue;
    if (name === "SETTLEMENT_ID" || name === "FINANCIAL_EVENT_GROUP_ID") {
      return { settlementId: value, settlementIdentifierType: name };
    }
  }
  return null;
}

function escapeIlikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function istDayStartUtc(ymd: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const ms = Date.parse(`${ymd}T00:00:00.000Z`);
  if (Number.isNaN(ms)) return null;
  return new Date(ms - IST_OFFSET_MS);
}

function toTransactionRow(row: typeof finTransactions.$inferSelect): FinancialTransactionRow {
  const settlement = extractSettlementRef(row.relatedIdentifiers);
  return {
    id: row.id,
    transactionId: row.transactionId,
    amazonOrderId: row.amazonOrderId,
    settlementId: settlement?.settlementId ?? null,
    settlementIdentifierType: settlement?.settlementIdentifierType ?? null,
    transactionType: row.transactionType,
    transactionStatus: row.transactionStatus,
    description: row.description,
    postedDate: row.postedDate,
    totalAmountMinor: row.totalAmountMinor,
    currency: row.currency,
  };
}

export async function listFinancialTransactions(
  db: Pick<Database, "select">,
  query: ListFinancialTransactionsQuery,
): Promise<ListFinancialTransactionsResult> {
  const conditions: SQL[] = [eq(finTransactions.sellerAccountId, query.sellerAccountId)];

  const q = query.q?.trim();
  if (q) {
    const pattern = `%${escapeIlikePattern(q)}%`;
    const searchCond = or(
      ilike(finTransactions.transactionId, pattern),
      ilike(finTransactions.amazonOrderId, pattern),
      ilike(finTransactions.transactionType, pattern),
      ilike(finTransactions.description, pattern),
    );
    if (searchCond) conditions.push(searchCond);
  }

  if (query.type) {
    conditions.push(eq(finTransactions.transactionType, query.type));
  }
  if (query.status) {
    conditions.push(eq(finTransactions.transactionStatus, query.status));
  }
  if (query.from) {
    const fromUtc = istDayStartUtc(query.from);
    if (fromUtc) conditions.push(gte(finTransactions.postedDate, fromUtc));
  }
  if (query.to) {
    const toUtc = istDayStartUtc(query.to);
    if (toUtc) {
      conditions.push(lt(finTransactions.postedDate, new Date(toUtc.getTime() + 86_400_000)));
    }
  }

  const orderBy =
    query.sort === "posted_asc"
      ? [asc(finTransactions.postedDate), asc(finTransactions.transactionId)]
      : query.sort === "amount_desc"
        ? [desc(finTransactions.totalAmountMinor), desc(finTransactions.postedDate)]
        : query.sort === "amount_asc"
          ? [asc(finTransactions.totalAmountMinor), desc(finTransactions.postedDate)]
          : [desc(finTransactions.postedDate), desc(finTransactions.transactionId)];

  const [matchingRows, facetRows] = await Promise.all([
    db
      .select()
      .from(finTransactions)
      .where(and(...conditions))
      .orderBy(...orderBy),
    db
      .select({
        transactionType: finTransactions.transactionType,
        transactionStatus: finTransactions.transactionStatus,
      })
      .from(finTransactions)
      .where(eq(finTransactions.sellerAccountId, query.sellerAccountId)),
  ]);

  const availableTypes = [...new Set(facetRows.map((r) => r.transactionType))].sort();
  const availableStatuses = [
    ...new Set(facetRows.map((r) => r.transactionStatus).filter((s): s is string => Boolean(s))),
  ].sort();

  let releasedCount = 0;
  let deferredCount = 0;
  let netAmountMinor = 0n;
  let creditsAmountMinor = 0n;
  let deductionsAmountMinor = 0n;
  let mixedCurrency = false;
  const firstCurrency = matchingRows[0]?.currency ?? null;

  for (const tx of matchingRows) {
    const statusUpper = (tx.transactionStatus ?? "").trim().toUpperCase();
    if (statusUpper === "RELEASED") releasedCount += 1;
    if (statusUpper === "DEFERRED") deferredCount += 1;
    if (tx.currency !== firstCurrency) mixedCurrency = true;
    netAmountMinor += tx.totalAmountMinor;
    if (tx.totalAmountMinor >= 0n) creditsAmountMinor += tx.totalAmountMinor;
    else deductionsAmountMinor += tx.totalAmountMinor;
  }

  const page = Math.max(1, query.page ?? 1);
  const size = Math.min(100, Math.max(10, query.size ?? 25));
  const start = (page - 1) * size;
  const paged = matchingRows.slice(start, start + size).map(toTransactionRow);

  const hasUniformCurrency = matchingRows.length > 0 && !mixedCurrency && firstCurrency !== null;

  return {
    rows: paged,
    total: matchingRows.length,
    aggregates: {
      totalCount: matchingRows.length,
      releasedCount,
      deferredCount,
      currency: hasUniformCurrency ? firstCurrency : null,
      netAmountMinor: hasUniformCurrency ? netAmountMinor : null,
      creditsAmountMinor: hasUniformCurrency ? creditsAmountMinor : null,
      deductionsAmountMinor: hasUniformCurrency ? deductionsAmountMinor : null,
    },
    availableTypes,
    availableStatuses,
  };
}

export async function getFinancialTransactionDetail(
  db: Pick<Database, "select">,
  sellerAccountId: string,
  transactionId: string,
): Promise<FinancialTransactionDetail | null> {
  const [txRow] = await db
    .select()
    .from(finTransactions)
    .where(
      and(
        eq(finTransactions.sellerAccountId, sellerAccountId),
        eq(finTransactions.transactionId, transactionId),
      ),
    )
    .limit(1);

  if (!txRow) return null;

  const breakdownRows = await db
    .select({
      id: finBreakdownLines.id,
      parentId: finBreakdownLines.parentId,
      breakdownType: finBreakdownLines.breakdownType,
      path: finBreakdownLines.path,
      sku: finBreakdownLines.sku,
      asin: finBreakdownLines.asin,
      amountMinor: finBreakdownLines.amountMinor,
      currency: finBreakdownLines.currency,
    })
    .from(finBreakdownLines)
    .where(
      and(
        eq(finBreakdownLines.sellerAccountId, sellerAccountId),
        inArray(finBreakdownLines.finTransactionId, [txRow.id]),
      ),
    )
    .orderBy(asc(finBreakdownLines.path), asc(finBreakdownLines.id));

  return {
    transaction: toTransactionRow(txRow),
    breakdowns: breakdownRows,
  };
}
