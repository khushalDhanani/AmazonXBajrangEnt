import { and, asc, count, desc, eq, gte, ilike, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import type { Database } from "./db.ts";
import { type FinTransactionWithBreakdowns } from "./finances.ts";
import { displayStatusSql, type OrdersSyncStatus } from "./order-queries.ts";
import {
  finBreakdownLines,
  finTransactions,
  orderItems,
  orders,
  sellerAccounts,
  skuCosts,
  syncState,
} from "./schema.ts";

export type OrderFinanceStatus = "pending" | "deferred" | "posted" | "not_applicable";

export interface NamedBreakdownAmount {
  breakdownType: string;
  amountMinor: bigint;
  currency: string;
}

export interface OrderFinanceSummary {
  status: OrderFinanceStatus;
  transactionCount: number;
  currency: string | null;
  productChargesMinor: bigint | null;
  taxMinor: bigint | null;
  tcsMinor: bigint | null;
  amazonFeesMinor: bigint | null;
  promoRebatesMinor: bigint | null;
  otherChargesMinor: bigint | null;
  netSettlementMinor: bigint | null;
  feeLines: NamedBreakdownAmount[];
  promoLines: NamedBreakdownAmount[];
  otherLines: NamedBreakdownAmount[];
}

/**
 * Why `netProfitMinor` is null: a SKU cost is missing, an order item has no SKU or quantity,
 * Finances transactions are pending (none synced) or deferred (not yet released), the
 * transactions could not be summarised in one currency, or the order is cancelled with no
 * transactions.
 */
export type ProfitUnavailableReason =
  | "missing_costs"
  | "missing_item_data"
  | "pending"
  | "deferred"
  | "finance_unavailable"
  | "not_applicable";

/** Seller-entered SKU costs (not Amazon data) applied to one order, and the derived profit. */
export interface OrderCostAndProfit {
  currency: string | null;
  totalCogsMinor: bigint | null;
  totalPackagingMinor: bigint | null;
  totalCostMinor: bigint | null;
  netProfitMinor: bigint | null;
  profitUnavailableReason: ProfitUnavailableReason | null;
  missingCostSkus: string[];
}

export interface OrderCostItemInput {
  sku: string | null;
  quantityOrdered: number | null;
}

export type SkuCostLookup = Pick<
  typeof skuCosts.$inferSelect,
  "sku" | "cogsMinor" | "packagingMinor" | "currency"
>;

function addToMap(map: Map<string, bigint>, key: string, delta: bigint): void {
  map.set(key, (map.get(key) ?? 0n) + delta);
}

function mapToNamedAmounts(map: Map<string, bigint>, currency: string): NamedBreakdownAmount[] {
  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([breakdownType, amountMinor]) => ({ breakdownType, amountMinor, currency }));
}

function isSupersededDeferredTx(
  tx: FinTransactionWithBreakdowns,
  txIds: ReadonlySet<string>,
  hasReleasedTx: boolean,
): boolean {
  if (tx.transactionStatus !== "DEFERRED_RELEASED") return false;
  if (Array.isArray(tx.relatedIdentifiers)) {
    for (const entry of tx.relatedIdentifiers) {
      if (
        typeof entry === "object" &&
        entry !== null &&
        (entry as { relatedIdentifierName?: unknown }).relatedIdentifierName ===
          "RELEASE_TRANSACTION_ID"
      ) {
        const value = (entry as { relatedIdentifierValue?: unknown }).relatedIdentifierValue;
        if (typeof value === "string" && txIds.has(value)) {
          return true;
        }
      }
    }
  }
  return hasReleasedTx;
}

function collectCategoryLines(
  tx: FinTransactionWithBreakdowns,
  root: FinTransactionWithBreakdowns["breakdownLines"][number],
  targetMap: Map<string, bigint>,
  fallbackLabel: string,
): void {
  const children = tx.breakdownLines.filter((child) => child.parentId === root.id);
  if (children.length > 0) {
    for (const child of children) {
      addToMap(targetMap, child.breakdownType, child.amountMinor);
    }
  } else {
    addToMap(targetMap, fallbackLabel, root.amountMinor);
  }
}

/**
 * Classifies Finances API v2024-06-19 breakdown lines for one order into verified top-level
 * buckets (ProductCharges, Tax, TaxCollectedAtSource, AmazonFees, PromoRebates, and
 * Other / unclassified), using the active transactions' `totalAmountMinor` as the authoritative
 * net settlement. Superseded `DEFERRED_RELEASED` rows (paired with a `RELEASED` transaction) are
 * excluded so matured settlements are never double-counted.
 */
export function summarizeTransactionBreakdowns(
  transactions: readonly FinTransactionWithBreakdowns[],
): OrderFinanceSummary {
  if (transactions.length === 0) {
    return {
      status: "pending",
      transactionCount: 0,
      currency: null,
      productChargesMinor: null,
      taxMinor: null,
      tcsMinor: null,
      amazonFeesMinor: null,
      promoRebatesMinor: null,
      otherChargesMinor: null,
      netSettlementMinor: null,
      feeLines: [],
      promoLines: [],
      otherLines: [],
    };
  }

  const txIds = new Set(transactions.map((tx) => tx.transactionId));
  const hasReleasedTx = transactions.some((tx) => tx.transactionStatus === "RELEASED");
  const activeTransactions = transactions.filter(
    (tx) => !isSupersededDeferredTx(tx, txIds, hasReleasedTx),
  );

  const status: OrderFinanceStatus = activeTransactions.some(
    (tx) => tx.transactionStatus === "DEFERRED",
  )
    ? "deferred"
    : "posted";

  const currencies = new Set(activeTransactions.map((tx) => tx.currency));
  if (currencies.size !== 1) {
    return {
      status,
      transactionCount: activeTransactions.length,
      currency: null,
      productChargesMinor: null,
      taxMinor: null,
      tcsMinor: null,
      amazonFeesMinor: null,
      promoRebatesMinor: null,
      otherChargesMinor: null,
      netSettlementMinor: null,
      feeLines: [],
      promoLines: [],
      otherLines: [],
    };
  }

  const currency = activeTransactions[0]?.currency ?? "INR";
  let netSettlementMinor = 0n;
  let productChargesMinor = 0n;
  let taxMinor = 0n;
  let tcsMinor = 0n;
  let amazonFeesMinor = 0n;
  let promoRebatesMinor = 0n;
  let otherChargesMinor = 0n;
  const feeMap = new Map<string, bigint>();
  const promoMap = new Map<string, bigint>();
  const otherMap = new Map<string, bigint>();

  for (const tx of activeTransactions) {
    netSettlementMinor += tx.totalAmountMinor;

    const itemRoots = tx.breakdownLines.filter(
      (line) => line.parentId === null && line.path.startsWith("items/"),
    );
    const roots =
      itemRoots.length > 0
        ? itemRoots
        : tx.breakdownLines.filter(
            (line) => line.parentId === null && line.path.startsWith("breakdowns/"),
          );

    for (const root of roots) {
      if (root.currency !== currency) {
        return {
          status,
          transactionCount: transactions.length,
          currency: null,
          productChargesMinor: null,
          taxMinor: null,
          tcsMinor: null,
          amazonFeesMinor: null,
          promoRebatesMinor: null,
          otherChargesMinor: null,
          netSettlementMinor: null,
          feeLines: [],
          promoLines: [],
          otherLines: [],
        };
      }

      switch (root.breakdownType) {
        case "ProductCharges":
          productChargesMinor += root.amountMinor;
          break;
        case "Tax":
          taxMinor += root.amountMinor;
          break;
        case "TaxCollectedAtSource":
          tcsMinor += root.amountMinor;
          break;
        case "AmazonFees":
          amazonFeesMinor += root.amountMinor;
          collectCategoryLines(tx, root, feeMap, tx.description?.trim() || "AmazonFees");
          break;
        case "PromoRebates":
          promoRebatesMinor += root.amountMinor;
          collectCategoryLines(tx, root, promoMap, root.breakdownType);
          break;
        default:
          otherChargesMinor += root.amountMinor;
          addToMap(otherMap, root.breakdownType, root.amountMinor);
          break;
      }
    }
  }

  return {
    status,
    transactionCount: activeTransactions.length,
    currency,
    productChargesMinor,
    taxMinor,
    tcsMinor,
    amazonFeesMinor,
    promoRebatesMinor,
    otherChargesMinor,
    netSettlementMinor,
    feeLines: mapToNamedAmounts(feeMap, currency),
    promoLines: mapToNamedAmounts(promoMap, currency),
    otherLines: mapToNamedAmounts(otherMap, currency),
  };
}

/**
 * Computes COGS + packaging per order item (`quantityOrdered * (cogsMinor + packagingMinor)`,
 * summed over every item line) and net profit (`netSettlementMinor - totalCostMinor`). Cost
 * fields are null whenever any item has no SKU, no quantity or no complete SKU cost. Net profit
 * is computed only for posted (non-deferred) transactions; otherwise it is null and
 * `profitUnavailableReason` says why.
 */
export function computeOrderCostAndProfit(
  items: readonly OrderCostItemInput[],
  skuCostMap: ReadonlyMap<string, SkuCostLookup>,
  financeSummary: Pick<OrderFinanceSummary, "status" | "currency" | "netSettlementMinor">,
): OrderCostAndProfit {
  const missingCostSkus: string[] = [];
  let costsComplete = items.length > 0;
  let totalCogs = 0n;
  let totalPackaging = 0n;
  const targetCurrency = financeSummary.currency;

  for (const item of items) {
    const sku = item.sku?.trim();
    if (!sku || item.quantityOrdered === null) {
      costsComplete = false;
      continue;
    }
    const cost = skuCostMap.get(sku);
    if (
      !cost ||
      cost.cogsMinor === null ||
      cost.packagingMinor === null ||
      (targetCurrency !== null && cost.currency !== targetCurrency)
    ) {
      if (!missingCostSkus.includes(sku)) {
        missingCostSkus.push(sku);
      }
      costsComplete = false;
      continue;
    }

    const qty = BigInt(item.quantityOrdered);
    totalCogs += qty * cost.cogsMinor;
    totalPackaging += qty * cost.packagingMinor;
  }

  if (!costsComplete) {
    return {
      currency: null,
      totalCogsMinor: null,
      totalPackagingMinor: null,
      totalCostMinor: null,
      netProfitMinor: null,
      profitUnavailableReason: missingCostSkus.length > 0 ? "missing_costs" : "missing_item_data",
      missingCostSkus,
    };
  }

  const totalCostMinor = totalCogs + totalPackaging;
  const costCurrency =
    targetCurrency ??
    (items[0]?.sku ? (skuCostMap.get(items[0].sku.trim())?.currency ?? "INR") : "INR");

  if (financeSummary.status !== "posted" || financeSummary.netSettlementMinor === null) {
    return {
      currency: costCurrency,
      totalCogsMinor: totalCogs,
      totalPackagingMinor: totalPackaging,
      totalCostMinor,
      netProfitMinor: null,
      profitUnavailableReason:
        financeSummary.status === "posted" ? "finance_unavailable" : financeSummary.status,
      missingCostSkus,
    };
  }

  return {
    currency: costCurrency,
    totalCogsMinor: totalCogs,
    totalPackagingMinor: totalPackaging,
    totalCostMinor,
    netProfitMinor: financeSummary.netSettlementMinor - totalCostMinor,
    profitUnavailableReason: null,
    missingCostSkus,
  };
}

/**
 * Counts non-cancelled orders that do not yet have any rows in `fin_transactions`.
 */
export async function getPendingFinancesCount(db: Database): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(orders)
    .where(
      sql`${orders.fulfillmentStatus} IS DISTINCT FROM 'CANCELLED'
        AND NOT EXISTS (
          SELECT 1 FROM "fin_transactions"
          WHERE "fin_transactions"."seller_account_id" = "orders"."seller_account_id"
            AND "fin_transactions"."amazon_order_id" = "orders"."amazon_order_id"
        )`,
    );
  return row?.total ?? 0;
}

export interface OrderFinanceDetail {
  summary: OrderFinanceSummary;
  transactions: FinTransactionWithBreakdowns[];
  costAndProfit: OrderCostAndProfit;
}

/**
 * Loads Finances API transactions, grouped summary, and SKU cost/profit for one order.
 */
export async function getOrderFinanceDetail(
  db: Database,
  sellerAccountId: string,
  amazonOrderId: string,
  items: readonly OrderCostItemInput[],
): Promise<OrderFinanceDetail> {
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

  const lines =
    transactions.length > 0
      ? await db
          .select()
          .from(finBreakdownLines)
          .where(
            inArray(
              finBreakdownLines.finTransactionId,
              transactions.map((t) => t.id),
            ),
          )
          .orderBy(asc(finBreakdownLines.path), asc(finBreakdownLines.id))
      : [];

  const linesByTx = new Map<string, (typeof finBreakdownLines.$inferSelect)[]>();
  for (const line of lines) {
    const list = linesByTx.get(line.finTransactionId);
    if (list) list.push(line);
    else linesByTx.set(line.finTransactionId, [line]);
  }

  const enriched: FinTransactionWithBreakdowns[] = transactions.map((tx) => ({
    ...tx,
    breakdownLines: linesByTx.get(tx.id) ?? [],
  }));

  const skus = [...new Set(items.map((item) => item.sku?.trim()).filter((s): s is string => !!s))];
  const costRows =
    skus.length > 0
      ? await db
          .select()
          .from(skuCosts)
          .where(and(eq(skuCosts.sellerAccountId, sellerAccountId), inArray(skuCosts.sku, skus)))
      : [];
  const costMap = new Map(costRows.map((row) => [row.sku, row]));

  const summary = summarizeTransactionBreakdowns(enriched);
  const costAndProfit = computeOrderCostAndProfit(items, costMap, summary);
  return { summary, transactions: enriched, costAndProfit };
}

export type FinanceFilterStatus = "all" | "settled" | "pending" | "missing_costs";

export interface FinanceOrdersQuery {
  createdFrom?: Date;
  createdBefore?: Date;
  search?: string;
  financeStatus?: FinanceFilterStatus;
  limit: number;
  offset?: number;
}

export interface FinanceOrderRow {
  id: string;
  sellerAccountId: string;
  amazonOrderId: string;
  createdTime: Date;
  fulfillmentStatus: string | null;
  displayStatus: string | null;
  fulfilledBy: string | null;
  skus: string[];
  finance: OrderFinanceSummary;
  costAndProfit: OrderCostAndProfit;
}

/**
 * Totals over the filtered orders. Money totals and net profit cover posted orders only; deferred
 * orders (funds not yet released) are totalled separately in `deferredNetMinor`.
 */
export interface FinanceOrdersAggregates {
  totalMatchingOrders: number;
  postedOrdersCount: number;
  deferredOrdersCount: number;
  pendingOrdersCount: number;
  postedMissingProfitCount: number;
  deferredCurrency: string | null;
  deferredNetMinor: bigint | null;
  currency: string | null;
  productChargesMinor: bigint | null;
  taxMinor: bigint | null;
  tcsMinor: bigint | null;
  amazonFeesMinor: bigint | null;
  promoRebatesMinor: bigint | null;
  otherChargesMinor: bigint | null;
  netSettlementMinor: bigint | null;
  netProfitMinor: bigint | null;
  unclassifiedTotals: NamedBreakdownAmount[];
}

export interface FinanceOrdersResult {
  rows: FinanceOrderRow[];
  total: number;
  aggregates: FinanceOrdersAggregates;
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * Queries orders with their synced Finances breakdown summaries, SKU costs, and net profit,
 * returning aggregate totals over the filtered orders plus the requested page.
 */
export async function listFinanceOrders(
  db: Database,
  query: FinanceOrdersQuery,
): Promise<FinanceOrdersResult> {
  if (!Number.isInteger(query.limit) || query.limit < 1) {
    throw new Error("limit must be a positive integer");
  }
  const offset = query.offset ?? 0;
  if (!Number.isInteger(offset) || offset < 0) {
    throw new Error("offset must be a non-negative integer");
  }

  const conditions: SQL[] = [];
  if (query.createdFrom) conditions.push(gte(orders.createdTime, query.createdFrom));
  if (query.createdBefore) conditions.push(lt(orders.createdTime, query.createdBefore));
  const search = query.search?.trim();
  if (search) {
    const pattern = `%${escapeLikePattern(search)}%`;
    const searchCond = or(
      ilike(orders.amazonOrderId, pattern),
      ilike(orders.sellerOrderId, pattern),
      sql`exists (select 1 from ${orderItems} where ${orderItems.orderId} = ${orders.id}
        and (${orderItems.sku} ilike ${pattern} or ${orderItems.asin} ilike ${pattern}))`,
    );
    if (searchCond) conditions.push(searchCond);
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const orderRows = await db
    .select({
      id: orders.id,
      sellerAccountId: orders.sellerAccountId,
      amazonOrderId: orders.amazonOrderId,
      createdTime: orders.createdTime,
      fulfillmentStatus: orders.fulfillmentStatus,
      displayStatus: displayStatusSql,
      fulfilledBy: orders.fulfilledBy,
    })
    .from(orders)
    .where(where)
    .orderBy(desc(orders.createdTime), asc(orders.id));

  if (orderRows.length === 0) {
    return {
      rows: [],
      total: 0,
      aggregates: {
        totalMatchingOrders: 0,
        postedOrdersCount: 0,
        deferredOrdersCount: 0,
        pendingOrdersCount: 0,
        postedMissingProfitCount: 0,
        deferredCurrency: null,
        deferredNetMinor: null,
        currency: null,
        productChargesMinor: null,
        taxMinor: null,
        tcsMinor: null,
        amazonFeesMinor: null,
        promoRebatesMinor: null,
        otherChargesMinor: null,
        netSettlementMinor: null,
        netProfitMinor: null,
        unclassifiedTotals: [],
      },
    };
  }

  const orderIds = orderRows.map((o) => o.id);
  const amazonOrderIds = [...new Set(orderRows.map((o) => o.amazonOrderId))];
  const sellerIds = [...new Set(orderRows.map((o) => o.sellerAccountId))];

  const [itemRows, txRows, costRows] = await Promise.all([
    db
      .select({
        orderId: orderItems.orderId,
        sku: orderItems.sku,
        quantityOrdered: orderItems.quantityOrdered,
      })
      .from(orderItems)
      .where(inArray(orderItems.orderId, orderIds)),
    db
      .select()
      .from(finTransactions)
      .where(
        and(
          inArray(finTransactions.sellerAccountId, sellerIds),
          inArray(finTransactions.amazonOrderId, amazonOrderIds),
        ),
      )
      .orderBy(asc(finTransactions.postedDate), asc(finTransactions.transactionId)),
    db.select().from(skuCosts).where(inArray(skuCosts.sellerAccountId, sellerIds)),
  ]);

  const breakdownRows =
    txRows.length > 0
      ? await db
          .select()
          .from(finBreakdownLines)
          .where(
            inArray(
              finBreakdownLines.finTransactionId,
              txRows.map((t) => t.id),
            ),
          )
          .orderBy(asc(finBreakdownLines.path), asc(finBreakdownLines.id))
      : [];

  const linesByTx = new Map<string, (typeof finBreakdownLines.$inferSelect)[]>();
  for (const line of breakdownRows) {
    const arr = linesByTx.get(line.finTransactionId);
    if (arr) arr.push(line);
    else linesByTx.set(line.finTransactionId, [line]);
  }

  const txsByOrderKey = new Map<string, FinTransactionWithBreakdowns[]>();
  for (const tx of txRows) {
    if (!tx.amazonOrderId) continue;
    const key = `${tx.sellerAccountId}\0${tx.amazonOrderId}`;
    const enriched: FinTransactionWithBreakdowns = {
      ...tx,
      breakdownLines: linesByTx.get(tx.id) ?? [],
    };
    const arr = txsByOrderKey.get(key);
    if (arr) arr.push(enriched);
    else txsByOrderKey.set(key, [enriched]);
  }

  const itemsByOrderId = new Map<string, OrderCostItemInput[]>();
  for (const item of itemRows) {
    const arr = itemsByOrderId.get(item.orderId);
    const entry = { sku: item.sku, quantityOrdered: item.quantityOrdered };
    if (arr) arr.push(entry);
    else itemsByOrderId.set(item.orderId, [entry]);
  }

  const costsBySeller = new Map<string, Map<string, SkuCostLookup>>();
  for (const cost of costRows) {
    let map = costsBySeller.get(cost.sellerAccountId);
    if (!map) {
      map = new Map();
      costsBySeller.set(cost.sellerAccountId, map);
    }
    map.set(cost.sku, cost);
  }

  const emptyCostMap = new Map<string, SkuCostLookup>();
  const allRows: FinanceOrderRow[] = orderRows.map((order) => {
    const items = itemsByOrderId.get(order.id) ?? [];
    const txs = txsByOrderKey.get(`${order.sellerAccountId}\0${order.amazonOrderId}`) ?? [];
    const costMap = costsBySeller.get(order.sellerAccountId) ?? emptyCostMap;
    const finance: OrderFinanceSummary =
      txs.length === 0 && order.fulfillmentStatus === "CANCELLED"
        ? { ...summarizeTransactionBreakdowns(txs), status: "not_applicable" }
        : summarizeTransactionBreakdowns(txs);
    const costAndProfit =
      finance.status === "not_applicable"
        ? {
            currency: null,
            totalCogsMinor: null,
            totalPackagingMinor: null,
            totalCostMinor: null,
            netProfitMinor: null,
            profitUnavailableReason: "not_applicable" as const,
            missingCostSkus: [],
          }
        : computeOrderCostAndProfit(items, costMap, finance);
    const skus = [...new Set(items.map((i) => i.sku?.trim()).filter((s): s is string => !!s))];
    return {
      ...order,
      skus,
      finance,
      costAndProfit,
    };
  });

  const filterStatus = query.financeStatus ?? "all";
  const filtered = allRows.filter((row) => {
    switch (filterStatus) {
      case "settled":
        return row.finance.status === "posted" || row.finance.status === "deferred";
      case "pending":
        return row.finance.status === "pending";
      case "missing_costs":
        return row.finance.status !== "not_applicable" && row.costAndProfit.totalCostMinor === null;
      default:
        return true;
    }
  });

  let postedOrdersCount = 0;
  let deferredOrdersCount = 0;
  let pendingOrdersCount = 0;
  let postedMissingProfitCount = 0;
  let deferredNetMinor = 0n;
  let deferredCurrency: string | null = null;
  let deferredUnsummable = false;
  let productChargesMinor = 0n;
  let taxMinor = 0n;
  let tcsMinor = 0n;
  let amazonFeesMinor = 0n;
  let promoRebatesMinor = 0n;
  let otherChargesMinor = 0n;
  let netSettlementMinor = 0n;
  let netProfitMinor = 0n;
  let mixedCurrency = false;
  let aggCurrency: string | null = null;
  // Keyed by currency and breakdown type so posted and deferred unmapped lines both stay visible.
  const unclassifiedMap = new Map<string, NamedBreakdownAmount>();
  const addUnclassified = (lines: readonly NamedBreakdownAmount[]) => {
    for (const line of lines) {
      const key = `${line.currency}\0${line.breakdownType}`;
      const existing = unclassifiedMap.get(key);
      unclassifiedMap.set(key, {
        ...line,
        amountMinor: (existing?.amountMinor ?? 0n) + line.amountMinor,
      });
    }
  };

  for (const row of filtered) {
    if (row.finance.status === "not_applicable") {
      continue;
    }
    if (row.finance.status === "pending") {
      pendingOrdersCount += 1;
      continue;
    }
    addUnclassified(row.finance.otherLines);
    if (row.finance.status === "deferred") {
      deferredOrdersCount += 1;
      if (
        row.finance.currency === null ||
        row.finance.netSettlementMinor === null ||
        (deferredCurrency !== null && deferredCurrency !== row.finance.currency)
      ) {
        deferredUnsummable = true;
      } else {
        deferredCurrency = row.finance.currency;
        deferredNetMinor += row.finance.netSettlementMinor;
      }
      continue;
    }

    postedOrdersCount += 1;
    if (row.finance.currency === null || row.finance.netSettlementMinor === null) {
      mixedCurrency = true;
      continue;
    }
    if (aggCurrency === null) {
      aggCurrency = row.finance.currency;
    } else if (aggCurrency !== row.finance.currency) {
      mixedCurrency = true;
    }

    productChargesMinor += row.finance.productChargesMinor ?? 0n;
    taxMinor += row.finance.taxMinor ?? 0n;
    tcsMinor += row.finance.tcsMinor ?? 0n;
    amazonFeesMinor += row.finance.amazonFeesMinor ?? 0n;
    promoRebatesMinor += row.finance.promoRebatesMinor ?? 0n;
    otherChargesMinor += row.finance.otherChargesMinor ?? 0n;
    netSettlementMinor += row.finance.netSettlementMinor;

    if (row.costAndProfit.netProfitMinor === null) {
      postedMissingProfitCount += 1;
    } else {
      netProfitMinor += row.costAndProfit.netProfitMinor;
    }
  }

  const resolvedCurrency = postedOrdersCount > 0 && !mixedCurrency ? aggCurrency : null;
  const allPostedPriced = resolvedCurrency !== null && postedMissingProfitCount === 0;
  const resolvedDeferredCurrency =
    deferredOrdersCount > 0 && !deferredUnsummable ? deferredCurrency : null;

  return {
    rows: filtered.slice(offset, offset + query.limit),
    total: filtered.length,
    aggregates: {
      totalMatchingOrders: filtered.length,
      postedOrdersCount,
      deferredOrdersCount,
      pendingOrdersCount,
      postedMissingProfitCount,
      deferredCurrency: resolvedDeferredCurrency,
      deferredNetMinor: resolvedDeferredCurrency !== null ? deferredNetMinor : null,
      currency: resolvedCurrency,
      productChargesMinor: resolvedCurrency !== null ? productChargesMinor : null,
      taxMinor: resolvedCurrency !== null ? taxMinor : null,
      tcsMinor: resolvedCurrency !== null ? tcsMinor : null,
      amazonFeesMinor: resolvedCurrency !== null ? amazonFeesMinor : null,
      promoRebatesMinor: resolvedCurrency !== null ? promoRebatesMinor : null,
      otherChargesMinor: resolvedCurrency !== null ? otherChargesMinor : null,
      netSettlementMinor: resolvedCurrency !== null ? netSettlementMinor : null,
      netProfitMinor: allPostedPriced ? netProfitMinor : null,
      unclassifiedTotals: [...unclassifiedMap.values()].sort(
        (a, b) =>
          a.breakdownType.localeCompare(b.breakdownType) || a.currency.localeCompare(b.currency),
      ),
    },
  };
}

/** Finances sync status for every seller account; accounts never synced have null fields. */
export async function listFinancesSyncStatus(db: Database): Promise<OrdersSyncStatus[]> {
  return db
    .select({
      sellerAccountId: sellerAccounts.id,
      sellerAccountName: sellerAccounts.name,
      lastSuccessAt: syncState.lastSuccessAt,
      lastError: syncState.lastError,
    })
    .from(sellerAccounts)
    .leftJoin(
      syncState,
      and(eq(syncState.sellerAccountId, sellerAccounts.id), eq(syncState.stream, "finances")),
    )
    .orderBy(asc(sellerAccounts.createdAt));
}
