import { and, asc, desc, eq, min } from "drizzle-orm";
import type { Database } from "./db.ts";
import { toMinorUnits } from "./money.ts";
import { finSummaries, finSummaryLines, orders, syncState } from "./schema.ts";

interface SummaryAmountInput {
  currencyAmount?: number | null;
  currencyCode?: string | null;
}

export interface SummaryBreakdownInput {
  breakdownType?: string | null;
  breakdownAmount?: SummaryAmountInput | null;
  breakdowns?: readonly SummaryBreakdownInput[] | null;
}

/** One listSummary summary, as `@amazonxbaj/spapi` returns it. */
export interface FinancialSummaryInput {
  partnerMetadata: { accountType: string; marketplaceId: string };
  periodStart: string;
  periodEnd: string;
  netProceeds: SummaryAmountInput;
  breakdowns?: readonly SummaryBreakdownInput[] | null;
}

export interface SaveFinancialSummariesInput {
  marketplaceId: string;
  /** First day of the month (YYYY-MM-DD); the month's stored summaries are replaced. */
  periodStart: string;
  periodEnd: string;
  summaries: readonly FinancialSummaryInput[];
  fetchedAt: Date;
}

export interface FinancialSummaryLine {
  path: string;
  breakdownType: string;
  depth: number;
  amountMinor: bigint;
  currency: string;
}

export interface StoredFinancialSummary {
  accountType: string;
  marketplaceId: string;
  periodStart: string;
  periodEnd: string;
  netProceedsMinor: bigint;
  currency: string;
  fetchedAt: Date;
  lines: FinancialSummaryLine[];
}

function amount(value: SummaryAmountInput | null | undefined, context: string) {
  const code = value?.currencyCode?.trim();
  if (!code || typeof value?.currencyAmount !== "number") {
    throw new Error(`${context}: amount or currency missing`);
  }
  return { amountMinor: toMinorUnits(value.currencyAmount, code), currency: code.toUpperCase() };
}

/** Flattens the breakdown tree into lines whose path joins the breakdown types with "/". */
function flattenBreakdowns(
  breakdowns: readonly SummaryBreakdownInput[] | null | undefined,
  parentPath: string,
  depth: number,
  out: FinancialSummaryLine[],
): FinancialSummaryLine[] {
  for (const breakdown of breakdowns ?? []) {
    const breakdownType = breakdown.breakdownType?.trim();
    if (!breakdownType) throw new Error(`Summary breakdown under "${parentPath}" has no type`);
    const path = parentPath ? `${parentPath}/${breakdownType}` : breakdownType;
    out.push({ path, breakdownType, depth, ...amount(breakdown.breakdownAmount, path) });
    flattenBreakdowns(breakdown.breakdowns, path, depth + 1, out);
  }
  return out;
}

/**
 * Replaces one month's stored summaries for a seller and marketplace with Amazon's latest figures,
 * in one transaction, so a re-fetch leaves exactly what Amazon returned. Amounts become integer
 * paise; more than two decimals is rejected, never rounded.
 */
export async function saveFinancialSummaries(
  db: Database,
  sellerAccountId: string,
  input: SaveFinancialSummariesInput,
): Promise<number> {
  const rows = input.summaries.map((summary) => {
    const { accountType, marketplaceId } = summary.partnerMetadata;
    if (marketplaceId !== input.marketplaceId) {
      throw new Error(`Summary for marketplace ${marketplaceId}, expected ${input.marketplaceId}`);
    }
    const net = amount(summary.netProceeds, `${accountType} net proceeds`);
    return {
      accountType,
      net,
      lines: flattenBreakdowns(summary.breakdowns, "", 0, []),
    };
  });

  await db.transaction(async (tx) => {
    await tx
      .delete(finSummaries)
      .where(
        and(
          eq(finSummaries.sellerAccountId, sellerAccountId),
          eq(finSummaries.marketplaceId, input.marketplaceId),
          eq(finSummaries.periodStart, input.periodStart),
        ),
      );
    for (const row of rows) {
      const [saved] = await tx
        .insert(finSummaries)
        .values({
          sellerAccountId,
          marketplaceId: input.marketplaceId,
          accountType: row.accountType,
          periodStart: input.periodStart,
          periodEnd: input.periodEnd,
          netProceedsMinor: row.net.amountMinor,
          currency: row.net.currency,
          fetchedAt: input.fetchedAt,
        })
        .returning({ id: finSummaries.id });
      if (!saved) throw new Error("Summary insert returned no row");
      if (row.lines.length > 0) {
        await tx
          .insert(finSummaryLines)
          .values(row.lines.map((line) => ({ summaryId: saved.id, ...line })));
      }
    }
  });
  return rows.length;
}

/** Months (first day, YYYY-MM-DD) with stored summaries for a seller, newest first. */
export async function listFinancialSummaryMonths(
  db: Database,
  sellerAccountId: string,
): Promise<string[]> {
  const rows = await db
    .selectDistinct({ periodStart: finSummaries.periodStart })
    .from(finSummaries)
    .where(eq(finSummaries.sellerAccountId, sellerAccountId))
    .orderBy(desc(finSummaries.periodStart));
  return rows.map((row) => row.periodStart);
}

/** One month's stored summaries with their lines, by account type; empty when not synced. */
export async function getFinancialSummaryMonth(
  db: Database,
  sellerAccountId: string,
  periodStart: string,
): Promise<StoredFinancialSummary[]> {
  const rows = await db
    .select()
    .from(finSummaries)
    .leftJoin(finSummaryLines, eq(finSummaryLines.summaryId, finSummaries.id))
    .where(
      and(
        eq(finSummaries.sellerAccountId, sellerAccountId),
        eq(finSummaries.periodStart, periodStart),
      ),
    )
    .orderBy(asc(finSummaries.accountType), asc(finSummaryLines.path));

  const byId = new Map<string, StoredFinancialSummary>();
  for (const { fin_summaries: summary, fin_summary_lines: line } of rows) {
    let stored = byId.get(summary.id);
    if (!stored) {
      stored = {
        accountType: summary.accountType,
        marketplaceId: summary.marketplaceId,
        periodStart: summary.periodStart,
        periodEnd: summary.periodEnd,
        netProceedsMinor: summary.netProceedsMinor,
        currency: summary.currency,
        fetchedAt: summary.fetchedAt,
        lines: [],
      };
      byId.set(summary.id, stored);
    }
    if (line) {
      stored.lines.push({
        path: line.path,
        breakdownType: line.breakdownType,
        depth: line.depth,
        amountMinor: line.amountMinor,
        currency: line.currency,
      });
    }
  }
  return [...byId.values()];
}

/**
 * What the summary sync needs to pick its months: whether the `finances_summary` stream has ever
 * succeeded, and the seller's earliest stored order time.
 */
export async function getFinanceSummarySyncStart(
  db: Database,
  sellerAccountId: string,
): Promise<{ hasSucceeded: boolean; earliestOrderTime: Date | null }> {
  const [state] = await db
    .select({ lastSuccessAt: syncState.lastSuccessAt })
    .from(syncState)
    .where(
      and(eq(syncState.sellerAccountId, sellerAccountId), eq(syncState.stream, "finances_summary")),
    );
  const [earliest] = await db
    .select({ createdTime: min(orders.createdTime) })
    .from(orders)
    .where(eq(orders.sellerAccountId, sellerAccountId));
  return {
    hasSucceeded: Boolean(state?.lastSuccessAt),
    earliestOrderTime: earliest?.createdTime ?? null,
  };
}
