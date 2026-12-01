import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "./db.ts";
import { toMinorUnits } from "./money.ts";
import { finBreakdownLines, finTransactions, orders } from "./schema.ts";

export interface FinanceCurrencyInput {
  currencyCode?: string | null;
  currencyAmount?: number | null;
}

export interface FinanceBreakdownInput {
  breakdownType?: string | null;
  breakdownAmount?: FinanceCurrencyInput | null;
  breakdowns?: FinanceBreakdownInput[] | null;
}

export interface FinanceItemInput {
  description?: string | null;
  relatedIdentifiers?:
    | {
        itemRelatedIdentifierName?: string | null;
        itemRelatedIdentifierValue?: string | null;
      }[]
    | null;
  totalAmount?: FinanceCurrencyInput | null;
  breakdowns?: FinanceBreakdownInput[] | null;
  contexts?: { contextType: string; [key: string]: unknown }[] | null;
}

export interface FinanceTransactionInput {
  transactionId?: string | null;
  transactionType?: string | null;
  transactionStatus?: string | null;
  description?: string | null;
  postedDate?: string | null;
  totalAmount?: FinanceCurrencyInput | null;
  relatedIdentifiers?:
    | {
        relatedIdentifierName?: string | null;
        relatedIdentifierValue?: string | null;
      }[]
    | null;
  items?: FinanceItemInput[] | null;
  breakdowns?: FinanceBreakdownInput[] | null;
}

export interface SaveFinTransactionsOptions {
  /** Fallback Amazon order ID when the transaction omits an ORDER_ID related identifier. */
  amazonOrderId?: string;
}

export type FinTransactionWithBreakdowns = typeof finTransactions.$inferSelect & {
  breakdownLines: (typeof finBreakdownLines.$inferSelect)[];
};

type DbTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

function parsePostedDate(value: string | null | undefined, transactionId: string): Date {
  if (!value) {
    throw new Error(`Finance transaction ${transactionId} is missing postedDate`);
  }
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    throw new Error(`Finance transaction ${transactionId} has invalid postedDate: ${value}`);
  }
  return new Date(ms);
}

function resolveAmazonOrderId(
  tx: FinanceTransactionInput,
  fallbackAmazonOrderId?: string,
): string | null {
  const fromIdentifiers = tx.relatedIdentifiers
    ?.find((entry) => entry.relatedIdentifierName === "ORDER_ID")
    ?.relatedIdentifierValue?.trim();
  if (fromIdentifiers) return fromIdentifiers;
  const fallback = fallbackAmazonOrderId?.trim();
  return fallback || null;
}

function resolveRequiredAmount(
  amount: FinanceCurrencyInput | null | undefined,
  label: string,
): { amountMinor: bigint; currency: string } {
  const currency = amount?.currencyCode?.trim().toUpperCase();
  if (!currency || amount?.currencyAmount === null || amount?.currencyAmount === undefined) {
    throw new Error(`${label} is missing currencyCode or currencyAmount`);
  }
  return {
    amountMinor: toMinorUnits(amount.currencyAmount, currency),
    currency,
  };
}

interface ItemProductContext {
  sku: string | null;
  asin: string | null;
}

function contextText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** SKU and ASIN from the item's ProductContext, exactly as returned (null when absent). */
function itemProductContext(item: FinanceItemInput): ItemProductContext {
  const context = item.contexts?.find((entry) => entry.contextType === "ProductContext");
  return { sku: contextText(context?.sku), asin: contextText(context?.asin) };
}

const NO_PRODUCT_CONTEXT: ItemProductContext = { sku: null, asin: null };

async function insertBreakdownTree(
  dbTx: DbTransaction,
  sellerAccountId: string,
  finTransactionId: string,
  breakdowns: readonly FinanceBreakdownInput[] | null | undefined,
  prefix: string,
  parentId: string | null,
  product: ItemProductContext,
): Promise<void> {
  if (!breakdowns || breakdowns.length === 0) return;

  for (const node of breakdowns) {
    const breakdownType = node.breakdownType?.trim() || "UNKNOWN";
    const path = `${prefix}/${breakdownType}`;
    const currency = node.breakdownAmount?.currencyCode?.trim().toUpperCase();
    const rawAmount = node.breakdownAmount?.currencyAmount;

    let nextParentId = parentId;
    if (currency && rawAmount !== null && rawAmount !== undefined) {
      const [inserted] = await dbTx
        .insert(finBreakdownLines)
        .values({
          sellerAccountId,
          finTransactionId,
          parentId,
          breakdownType,
          path,
          sku: product.sku,
          asin: product.asin,
          amountMinor: toMinorUnits(rawAmount, currency),
          currency,
        })
        .returning({ id: finBreakdownLines.id });

      if (!inserted) {
        throw new Error(`Failed to insert breakdown line at ${path}`);
      }
      nextParentId = inserted.id;
    }

    if (node.breakdowns && node.breakdowns.length > 0) {
      await insertBreakdownTree(
        dbTx,
        sellerAccountId,
        finTransactionId,
        node.breakdowns,
        path,
        nextParentId,
        product,
      );
    }
  }
}

/**
 * Idempotently persists Finances API transactions and their hierarchical summary (`breakdowns/...`)
 * and item (`items/<index>/...`) breakdown lines in a single database transaction.
 */
export async function saveFinTransactions(
  db: Database,
  sellerAccountId: string,
  transactions: readonly FinanceTransactionInput[],
  options: SaveFinTransactionsOptions = {},
): Promise<number> {
  if (transactions.length === 0) return 0;

  await db.transaction(async (dbTx) => {
    const now = new Date();

    for (const input of transactions) {
      const transactionId = input.transactionId?.trim();
      if (!transactionId) {
        throw new Error("Finance transaction is missing transactionId");
      }
      const transactionType = input.transactionType?.trim();
      if (!transactionType) {
        throw new Error(`Finance transaction ${transactionId} is missing transactionType`);
      }

      const postedDate = parsePostedDate(input.postedDate, transactionId);
      const { amountMinor: totalAmountMinor, currency } = resolveRequiredAmount(
        input.totalAmount,
        `Finance transaction ${transactionId} totalAmount`,
      );
      const amazonOrderId = resolveAmazonOrderId(input, options.amazonOrderId);
      const relatedIdentifiers = input.relatedIdentifiers ?? null;

      const [savedTx] = await dbTx
        .insert(finTransactions)
        .values({
          sellerAccountId,
          transactionId,
          amazonOrderId,
          transactionType,
          transactionStatus: input.transactionStatus?.trim() || null,
          description: input.description?.trim() || null,
          postedDate,
          totalAmountMinor,
          currency,
          relatedIdentifiers,
        })
        .onConflictDoUpdate({
          target: [finTransactions.sellerAccountId, finTransactions.transactionId],
          set: {
            amazonOrderId,
            transactionType,
            transactionStatus: input.transactionStatus?.trim() || null,
            description: input.description?.trim() || null,
            postedDate,
            totalAmountMinor,
            currency,
            relatedIdentifiers,
            updatedAt: now,
          },
        })
        .returning({ id: finTransactions.id });

      if (!savedTx) {
        throw new Error(`Failed to upsert finance transaction ${transactionId}`);
      }

      await dbTx
        .delete(finBreakdownLines)
        .where(eq(finBreakdownLines.finTransactionId, savedTx.id));

      await insertBreakdownTree(
        dbTx,
        sellerAccountId,
        savedTx.id,
        input.breakdowns,
        "breakdowns",
        null,
        NO_PRODUCT_CONTEXT,
      );

      for (let index = 0; index < (input.items?.length ?? 0); index += 1) {
        const item = input.items?.[index];
        if (!item?.breakdowns || item.breakdowns.length === 0) continue;
        await insertBreakdownTree(
          dbTx,
          sellerAccountId,
          savedTx.id,
          item.breakdowns,
          `items/${index}`,
          null,
          itemProductContext(item),
        );
      }
    }
  });

  return transactions.length;
}

function col(table: string, column: string) {
  return sql`${sql.identifier(table)}.${sql.identifier(column)}`;
}

/**
 * Lists Amazon order IDs for a seller account that should be synced via Finances listTransactions:
 * - non-cancelled orders with no rows in `fin_transactions` yet,
 * - any order updated at or after `lookbackSince` (captures 48h posting lag and DEFERRED->RELEASED),
 * - any order with a return recorded/updated at or after `lookbackSince` (captures refunds),
 * - any order with a transaction still `DEFERRED`, however old, so a late release is never missed.
 */
export async function listOrderIdsForFinanceSync(
  db: Database,
  sellerAccountId: string,
  lookbackSince: Date,
): Promise<string[]> {
  if (Number.isNaN(lookbackSince.getTime())) {
    throw new Error("lookbackSince must be a valid Date");
  }

  const O = (column: string) => col("orders", column);
  const F = (column: string) => col("fin_transactions", column);
  const R = (column: string) => col("order_returns", column);

  const rows = await db
    .select({ amazonOrderId: orders.amazonOrderId })
    .from(orders)
    .where(
      and(
        eq(orders.sellerAccountId, sellerAccountId),
        sql`(
          (
            ${O("fulfillment_status")} IS DISTINCT FROM 'CANCELLED'
            AND NOT EXISTS (
              SELECT 1 FROM "fin_transactions"
              WHERE ${F("seller_account_id")} = ${O("seller_account_id")}
                AND ${F("amazon_order_id")} = ${O("amazon_order_id")}
            )
          )
          OR ${O("last_updated_time")} >= ${lookbackSince}
          OR EXISTS (
            SELECT 1 FROM "order_returns"
            WHERE ${R("seller_account_id")} = ${O("seller_account_id")}
              AND ${R("amazon_order_id")} = ${O("amazon_order_id")}
              AND (${R("return_date")} >= ${lookbackSince} OR ${R("updated_at")} >= ${lookbackSince})
          )
          OR EXISTS (
            SELECT 1 FROM "fin_transactions"
            WHERE ${F("seller_account_id")} = ${O("seller_account_id")}
              AND ${F("amazon_order_id")} = ${O("amazon_order_id")}
              AND ${F("transaction_status")} = 'DEFERRED'
          )
        )`,
      ),
    )
    .orderBy(desc(orders.lastUpdatedTime), asc(orders.amazonOrderId));

  return rows.map((row) => row.amazonOrderId);
}

/**
 * Loads stored finance transactions and their breakdown lines for one order.
 */
export async function listOrderFinTransactions(
  db: Database,
  sellerAccountId: string,
  amazonOrderId: string,
): Promise<FinTransactionWithBreakdowns[]> {
  const transactions = await db
    .select()
    .from(finTransactions)
    .where(
      and(
        eq(finTransactions.sellerAccountId, sellerAccountId),
        eq(finTransactions.amazonOrderId, amazonOrderId),
      ),
    )
    .orderBy(asc(finTransactions.postedDate), asc(finTransactions.transactionId));

  if (transactions.length === 0) return [];

  const lines = await db
    .select()
    .from(finBreakdownLines)
    .where(
      inArray(
        finBreakdownLines.finTransactionId,
        transactions.map((t) => t.id),
      ),
    )
    .orderBy(asc(finBreakdownLines.path), asc(finBreakdownLines.id));

  const linesByTxId = new Map<string, (typeof finBreakdownLines.$inferSelect)[]>();
  for (const line of lines) {
    const bucket = linesByTxId.get(line.finTransactionId);
    if (bucket) {
      bucket.push(line);
    } else {
      linesByTxId.set(line.finTransactionId, [line]);
    }
  }

  return transactions.map((tx) => ({
    ...tx,
    breakdownLines: linesByTxId.get(tx.id) ?? [],
  }));
}
