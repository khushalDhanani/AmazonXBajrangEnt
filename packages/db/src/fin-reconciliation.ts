import { IST_OFFSET_MS } from "@amazonxbaj/shared";
import { and, asc, eq, gte, inArray, lt, ne, type SQL } from "drizzle-orm";
import type { Database } from "./db.ts";
import { finBreakdownLines, finTransactions, orders } from "./schema.ts";

export interface FinanceReconciliationQuery {
  sellerAccountId: string;
  from?: string;
  to?: string;
}

export interface TransactionReconciliationDiscrepancy {
  transactionId: string;
  amazonOrderId: string | null;
  transactionType: string;
  postedDate: Date;
  currency: string;
  transactionTotalMinor: bigint;
  breakdownSumMinor: bigint;
  differenceMinor: bigint;
}

export interface FinanceReconciliationResult {
  nonCancelledOrdersCount: number;
  ordersWithFinancesCount: number;
  ordersPendingFinancesCount: number;
  totalTransactionsCount: number;
  reconciledTransactionsCount: number;
  mismatchedTransactionsCount: number;
  noBreakdownLinesCount: number;
  transactionsWithoutOrderIdCount: number;
  transactionsWithoutSettlementIdCount: number;
  discrepancies: TransactionReconciliationDiscrepancy[];
}

function istDayStartUtc(ymd: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const ms = Date.parse(`${ymd}T00:00:00.000Z`);
  if (Number.isNaN(ms)) return null;
  return new Date(ms - IST_OFFSET_MS);
}

function hasSettlementReference(relatedIdentifiers: unknown): boolean {
  if (!Array.isArray(relatedIdentifiers)) return false;
  for (const entry of relatedIdentifiers as Array<{
    relatedIdentifierName?: unknown;
    relatedIdentifierValue?: unknown;
  }>) {
    const name =
      typeof entry?.relatedIdentifierName === "string" ? entry.relatedIdentifierName.trim() : "";
    const value =
      typeof entry?.relatedIdentifierValue === "string" ? entry.relatedIdentifierValue.trim() : "";
    if (value && (name === "SETTLEMENT_ID" || name === "FINANCIAL_EVENT_GROUP_ID")) {
      return true;
    }
  }
  return false;
}

export async function getFinanceReconciliation(
  db: Pick<Database, "select">,
  query: FinanceReconciliationQuery,
): Promise<FinanceReconciliationResult> {
  const orderConditions: SQL[] = [
    eq(orders.sellerAccountId, query.sellerAccountId),
    ne(orders.fulfillmentStatus, "CANCELLED"),
  ];
  const txConditions: SQL[] = [eq(finTransactions.sellerAccountId, query.sellerAccountId)];

  if (query.from) {
    const fromUtc = istDayStartUtc(query.from);
    if (fromUtc) {
      orderConditions.push(gte(orders.createdTime, fromUtc));
      txConditions.push(gte(finTransactions.postedDate, fromUtc));
    }
  }
  if (query.to) {
    const toUtc = istDayStartUtc(query.to);
    if (toUtc) {
      const endExclusive = new Date(toUtc.getTime() + 86_400_000);
      orderConditions.push(lt(orders.createdTime, endExclusive));
      txConditions.push(lt(finTransactions.postedDate, endExclusive));
    }
  }

  const [orderRows, txRows] = await Promise.all([
    db
      .select({ amazonOrderId: orders.amazonOrderId })
      .from(orders)
      .where(and(...orderConditions)),
    db
      .select()
      .from(finTransactions)
      .where(and(...txConditions))
      .orderBy(asc(finTransactions.postedDate), asc(finTransactions.transactionId)),
  ]);

  const txOrderIds = new Set(
    txRows.map((t) => t.amazonOrderId).filter((id): id is string => Boolean(id)),
  );
  let ordersWithFinancesCount = 0;
  for (const order of orderRows) {
    if (txOrderIds.has(order.amazonOrderId)) ordersWithFinancesCount += 1;
  }
  const ordersPendingFinancesCount = orderRows.length - ordersWithFinancesCount;

  const linesByTx = new Map<string, (typeof finBreakdownLines.$inferSelect)[]>();
  if (txRows.length > 0) {
    const breakdownRows = await db
      .select()
      .from(finBreakdownLines)
      .where(
        and(
          eq(finBreakdownLines.sellerAccountId, query.sellerAccountId),
          inArray(
            finBreakdownLines.finTransactionId,
            txRows.map((t) => t.id),
          ),
        ),
      );
    for (const line of breakdownRows) {
      const list = linesByTx.get(line.finTransactionId);
      if (list) list.push(line);
      else linesByTx.set(line.finTransactionId, [line]);
    }
  }

  let reconciledTransactionsCount = 0;
  let mismatchedTransactionsCount = 0;
  let noBreakdownLinesCount = 0;
  let transactionsWithoutOrderIdCount = 0;
  let transactionsWithoutSettlementIdCount = 0;
  const discrepancies: TransactionReconciliationDiscrepancy[] = [];

  for (const tx of txRows) {
    if (!tx.amazonOrderId) transactionsWithoutOrderIdCount += 1;
    if (!hasSettlementReference(tx.relatedIdentifiers)) transactionsWithoutSettlementIdCount += 1;

    const lines = linesByTx.get(tx.id) ?? [];
    if (lines.length === 0) {
      noBreakdownLinesCount += 1;
      continue;
    }

    const topLevel = lines.filter((l) => l.parentId === null);
    const itemRoots = topLevel.filter((l) => l.path.startsWith("items/"));
    const roots = itemRoots.length > 0 ? itemRoots : topLevel;

    let breakdownSumMinor = 0n;
    let mixedCurrency = false;
    for (const root of roots) {
      if (root.currency !== tx.currency) mixedCurrency = true;
      breakdownSumMinor += root.amountMinor;
    }

    if (mixedCurrency) {
      mismatchedTransactionsCount += 1;
      continue;
    }

    const differenceMinor = tx.totalAmountMinor - breakdownSumMinor;
    if (differenceMinor === 0n) {
      reconciledTransactionsCount += 1;
    } else {
      mismatchedTransactionsCount += 1;
      discrepancies.push({
        transactionId: tx.transactionId,
        amazonOrderId: tx.amazonOrderId,
        transactionType: tx.transactionType,
        postedDate: tx.postedDate,
        currency: tx.currency,
        transactionTotalMinor: tx.totalAmountMinor,
        breakdownSumMinor,
        differenceMinor,
      });
    }
  }

  return {
    nonCancelledOrdersCount: orderRows.length,
    ordersWithFinancesCount,
    ordersPendingFinancesCount,
    totalTransactionsCount: txRows.length,
    reconciledTransactionsCount,
    mismatchedTransactionsCount,
    noBreakdownLinesCount,
    transactionsWithoutOrderIdCount,
    transactionsWithoutSettlementIdCount,
    discrepancies,
  };
}
