import { and, asc, count, desc, eq, gte, ilike, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import type { Database } from "./db.ts";
import { listOrderFinTransactions, type FinTransactionWithBreakdowns } from "./finances.ts";
import { displayStatusSql, type OrdersSyncStatus } from "./order-queries.ts";
import {
  finBreakdownLines,
  finTransactions,
  orderCostTreatments,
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
 * Why a profit figure is null: a seller input is missing (COGS, packing, GST % or GST mode), an
 * order item has no SKU or quantity, the Orders API and Finances API SKU/ASIN disagree or one is
 * missing, a returned order has no recovered/lost mark, Finances transactions are pending (none
 * synced) or deferred (not yet released), the transactions could not be summarised in one
 * currency, or the order is cancelled with no transactions.
 */
export type ProfitUnavailableReason =
  | "cogs_not_set"
  | "packing_not_set"
  | "gst_rate_not_set"
  | "gst_mode_not_set"
  | "missing_item_data"
  | "sku_mismatch"
  | "return_unmarked"
  | "pending"
  | "deferred"
  | "finance_unavailable"
  | "not_applicable";

export type GstMode = "inclusive" | "exclusive";
export type ReturnCostTreatment = "recovered" | "lost";

/** Seller-entered SKU costs (not Amazon data) applied to one order, and the derived profit. */
export interface OrderCostAndProfit {
  currency: string | null;
  totalCogsMinor: bigint | null;
  totalPackagingMinor: bigint | null;
  totalGstMinor: bigint | null;
  totalCostMinor: bigint | null;
  netProfitMinor: bigint | null;
  profitUnavailableReason: ProfitUnavailableReason | null;
  missingCostSkus: string[];
}

export interface OrderCostItemInput {
  sku: string | null;
  asin: string | null;
  quantityOrdered: number | null;
}

export type SkuCostLookup = Pick<
  typeof skuCosts.$inferSelect,
  "sku" | "cogsMinor" | "packagingMinor" | "gstRateBp" | "gstMode" | "currency"
>;

/** One Orders API item compared with the Finances API ProductContext. `issue` null = agree. */
export interface ProductCheck {
  orderSku: string | null;
  orderAsin: string | null;
  financeSku: string | null;
  financeAsin: string | null;
  issue: string | null;
}

/** Profit terms for one SKU. Every term is shown separately; null means not available. */
export interface SkuProfitRow {
  sku: string | null;
  quantity: number | null;
  amazonNetMinor: bigint | null;
  cogsMinor: bigint | null;
  packingMinor: bigint | null;
  /** GST deducted from profit (exclusive mode only). */
  gstMinor: bigint | null;
  /** GST already inside COGS + packing (inclusive mode), displayed only, never deducted. */
  gstIncludedMinor: bigint | null;
  gstRateBp: number | null;
  gstMode: GstMode | null;
  returnTreatment: ReturnCostTreatment | null;
  profitMinor: bigint | null;
  reason: ProfitUnavailableReason | null;
}

export interface OrderProfit {
  currency: string | null;
  isReturned: boolean;
  returnTreatment: ReturnCostTreatment | null;
  productChecks: ProductCheck[];
  /** Amazon net per transaction type (e.g. sale and refund as separate rows), active only. */
  netByTransactionType: NamedBreakdownAmount[];
  skus: SkuProfitRow[];
  /**
   * Amazon item lines without a ProductContext SKU, plus transactions without item lines. Null
   * when Amazon returned no such lines (or no transactions), never a defaulted zero.
   */
  unattributedNetMinor: bigint | null;
  amazonNetMinor: bigint | null;
  totalCogsMinor: bigint | null;
  totalPackingMinor: bigint | null;
  totalGstMinor: bigint | null;
  totalProfitMinor: bigint | null;
  reason: ProfitUnavailableReason | null;
}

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

/** Drops superseded `DEFERRED_RELEASED` rows so a matured settlement is counted once. */
export function activeFinTransactions(
  transactions: readonly FinTransactionWithBreakdowns[],
): FinTransactionWithBreakdowns[] {
  const txIds = new Set(transactions.map((tx) => tx.transactionId));
  const hasReleasedTx = transactions.some((tx) => tx.transactionStatus === "RELEASED");
  return transactions.filter((tx) => !isSupersededDeferredTx(tx, txIds, hasReleasedTx));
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

  const activeTransactions = activeFinTransactions(transactions);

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
  // Buckets Amazon returned no line for stay null ("Not available"), never a defaulted zero.
  const seen = new Set<string>();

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
          seen.add("productChargesMinor");
          productChargesMinor += root.amountMinor;
          break;
        case "Tax":
          seen.add("taxMinor");
          taxMinor += root.amountMinor;
          break;
        case "TaxCollectedAtSource":
          seen.add("tcsMinor");
          tcsMinor += root.amountMinor;
          break;
        case "AmazonFees":
          seen.add("amazonFeesMinor");
          amazonFeesMinor += root.amountMinor;
          collectCategoryLines(tx, root, feeMap, tx.description?.trim() || "AmazonFees");
          break;
        case "PromoRebates":
          seen.add("promoRebatesMinor");
          promoRebatesMinor += root.amountMinor;
          collectCategoryLines(tx, root, promoMap, root.breakdownType);
          break;
        default:
          seen.add("otherChargesMinor");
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
    productChargesMinor: seen.has("productChargesMinor") ? productChargesMinor : null,
    taxMinor: seen.has("taxMinor") ? taxMinor : null,
    tcsMinor: seen.has("tcsMinor") ? tcsMinor : null,
    amazonFeesMinor: seen.has("amazonFeesMinor") ? amazonFeesMinor : null,
    promoRebatesMinor: seen.has("promoRebatesMinor") ? promoRebatesMinor : null,
    otherChargesMinor: seen.has("otherChargesMinor") ? otherChargesMinor : null,
    netSettlementMinor,
    feeLines: mapToNamedAmounts(feeMap, currency),
    promoLines: mapToNamedAmounts(promoMap, currency),
    otherLines: mapToNamedAmounts(otherMap, currency),
  };
}

/** Rounds a non-negative ratio to the nearest paise, halves up. */
function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  return (numerator * 2n + denominator) / (denominator * 2n);
}

function isItemRoot(line: FinTransactionWithBreakdowns["breakdownLines"][number]): boolean {
  return line.parentId === null && /^items\/\d+\//.test(line.path);
}

const COST_REASONS: readonly ProfitUnavailableReason[] = [
  "missing_item_data",
  "cogs_not_set",
  "packing_not_set",
  "gst_rate_not_set",
  "gst_mode_not_set",
  "finance_unavailable",
];

function compareProducts(
  items: readonly OrderCostItemInput[],
  active: readonly FinTransactionWithBreakdowns[],
): ProductCheck[] {
  const pairs = new Map<string, { sku: string | null; asin: string | null }>();
  for (const tx of active) {
    for (const line of tx.breakdownLines) {
      if (!isItemRoot(line) || (line.sku === null && line.asin === null)) continue;
      pairs.set(`${line.sku}\0${line.asin}`, { sku: line.sku, asin: line.asin });
    }
  }
  const financeProducts = [...pairs.values()];
  const matched = new Set<{ sku: string | null; asin: string | null }>();
  const checks: ProductCheck[] = items.map((item) => {
    const orderSku = item.sku?.trim() || null;
    const orderAsin = item.asin?.trim() || null;
    if (active.length === 0) {
      return {
        orderSku,
        orderAsin,
        financeSku: null,
        financeAsin: null,
        issue: "No Finances transactions synced yet",
      };
    }
    const match =
      financeProducts.find((p) => orderSku !== null && p.sku === orderSku) ??
      financeProducts.find((p) => orderAsin !== null && p.asin === orderAsin);
    if (!match) {
      return {
        orderSku,
        orderAsin,
        financeSku: null,
        financeAsin: null,
        issue: "Not found in Finances ProductContext",
      };
    }
    matched.add(match);
    const issues: string[] = [];
    if (orderSku === null) issues.push("SKU missing in Orders API");
    if (match.sku === null) issues.push("SKU missing in Finances");
    if (orderSku !== null && match.sku !== null && orderSku !== match.sku) {
      issues.push("SKU differs");
    }
    if (orderAsin === null) issues.push("ASIN missing in Orders API");
    if (match.asin === null) issues.push("ASIN missing in Finances");
    if (orderAsin !== null && match.asin !== null && orderAsin !== match.asin) {
      issues.push("ASIN differs");
    }
    return {
      orderSku,
      orderAsin,
      financeSku: match.sku,
      financeAsin: match.asin,
      issue: issues.length > 0 ? issues.join("; ") : null,
    };
  });
  for (const product of financeProducts) {
    if (matched.has(product)) continue;
    checks.push({
      orderSku: null,
      orderAsin: null,
      financeSku: product.sku,
      financeAsin: product.asin,
      issue: "Not in Orders API items",
    });
  }
  return checks;
}

/**
 * Per-SKU and order profit: Amazon net (Finances API) - COGS - packing - GST, with every term
 * kept separately. Costs use the Orders API quantity of every item line for the SKU. GST is
 * `(COGS + packing) * rate` and deducted only in exclusive mode; in inclusive mode the included
 * portion `(COGS + packing) * rate / (1 + rate)` is shown but not deducted. A returned order needs
 * the seller's mark: "recovered" charges no COGS, packing or GST, "lost" charges them in full.
 * Profit is derived only from posted transactions with complete, agreeing data; otherwise it is
 * null and `reason` says why. Amazon's transaction totals are the order's net.
 */
export function computeOrderProfit(input: {
  items: readonly OrderCostItemInput[];
  transactions: readonly FinTransactionWithBreakdowns[];
  finance: Pick<OrderFinanceSummary, "status" | "currency" | "netSettlementMinor">;
  skuCosts: ReadonlyMap<string, SkuCostLookup>;
  returnTreatment: ReturnCostTreatment | null;
}): OrderProfit {
  const { items, finance, returnTreatment } = input;
  const active = activeFinTransactions(input.transactions);
  const currency = finance.currency;
  const isReturned = active.some((tx) => tx.transactionType === "Refund");
  const productChecks = compareProducts(items, active);
  const flagged = new Set(
    productChecks.filter((c) => c.issue !== null).flatMap((c) => [c.orderSku, c.financeSku]),
  );
  const anyFlag = productChecks.some((c) => c.issue !== null);

  let unattributedSum = 0n;
  let hasUnattributed = false;
  const netBySku = new Map<string, bigint>();
  for (const tx of active) {
    const roots = tx.breakdownLines.filter(isItemRoot);
    if (roots.length === 0) {
      unattributedSum += tx.totalAmountMinor;
      hasUnattributed = true;
      continue;
    }
    for (const root of roots) {
      if (root.sku === null) {
        unattributedSum += root.amountMinor;
        hasUnattributed = true;
      } else {
        netBySku.set(root.sku, (netBySku.get(root.sku) ?? 0n) + root.amountMinor);
      }
    }
  }

  const order: (string | null)[] = [];
  const qtyBySku = new Map<string | null, number | null>();
  for (const item of items) {
    const sku = item.sku?.trim() || null;
    if (!qtyBySku.has(sku)) order.push(sku);
    const previous = qtyBySku.has(sku) ? (qtyBySku.get(sku) ?? null) : 0;
    qtyBySku.set(
      sku,
      previous === null || item.quantityOrdered === null ? null : previous + item.quantityOrdered,
    );
  }

  const financeReason: ProfitUnavailableReason | null =
    finance.status === "posted"
      ? finance.netSettlementMinor === null
        ? "finance_unavailable"
        : null
      : finance.status;

  const skus: SkuProfitRow[] = order.map((sku) => {
    const quantity = qtyBySku.get(sku) ?? null;
    const cost = sku === null ? undefined : input.skuCosts.get(sku);
    const usableCost = cost && (currency === null || cost.currency === currency) ? cost : undefined;
    const gstMode =
      usableCost?.gstMode === "inclusive" || usableCost?.gstMode === "exclusive"
        ? usableCost.gstMode
        : null;
    const gstRateBp = usableCost?.gstRateBp ?? null;
    const qty = quantity === null || sku === null ? null : BigInt(quantity);
    const recovered = isReturned && returnTreatment === "recovered";

    let cogsMinor: bigint | null =
      qty !== null && usableCost?.cogsMinor != null ? qty * usableCost.cogsMinor : null;
    let packingMinor: bigint | null =
      qty !== null && usableCost?.packagingMinor != null ? qty * usableCost.packagingMinor : null;
    const base = cogsMinor !== null && packingMinor !== null ? cogsMinor + packingMinor : null;
    let gstMinor: bigint | null = null;
    let gstIncludedMinor: bigint | null = null;
    if (base !== null && gstRateBp !== null && gstMode !== null) {
      const bp = BigInt(gstRateBp);
      if (gstMode === "exclusive") {
        gstMinor = roundHalfUp(base * bp, 10000n);
      } else {
        gstMinor = 0n;
        gstIncludedMinor = roundHalfUp(base * bp, 10000n + bp);
      }
    }
    if (recovered) {
      cogsMinor = cogsMinor === null ? null : 0n;
      packingMinor = packingMinor === null ? null : 0n;
      gstMinor = gstMinor === null ? null : 0n;
    }

    const amazonNetMinor = sku === null ? null : (netBySku.get(sku) ?? null);
    const reason: ProfitUnavailableReason | null =
      sku === null || quantity === null
        ? "missing_item_data"
        : cost && !usableCost
          ? "finance_unavailable"
          : usableCost?.cogsMinor == null
            ? "cogs_not_set"
            : usableCost.packagingMinor === null
              ? "packing_not_set"
              : gstRateBp === null
                ? "gst_rate_not_set"
                : gstMode === null
                  ? "gst_mode_not_set"
                  : flagged.has(sku) || amazonNetMinor === null
                    ? (financeReason ?? "sku_mismatch")
                    : isReturned && returnTreatment === null
                      ? "return_unmarked"
                      : financeReason;

    return {
      sku,
      quantity,
      amazonNetMinor,
      cogsMinor,
      packingMinor,
      gstMinor,
      gstIncludedMinor,
      gstRateBp,
      gstMode,
      returnTreatment: isReturned ? returnTreatment : null,
      profitMinor:
        reason === null && amazonNetMinor !== null && cogsMinor !== null && packingMinor !== null
          ? amazonNetMinor - cogsMinor - packingMinor - (gstMinor ?? 0n)
          : null,
      reason,
    };
  });

  const sumOf = (pick: (row: SkuProfitRow) => bigint | null): bigint | null => {
    let total = 0n;
    for (const row of skus) {
      const value = pick(row);
      if (value === null) return null;
      total += value;
    }
    return skus.length > 0 ? total : null;
  };
  const totalCogsMinor = sumOf((r) => r.cogsMinor);
  const totalPackingMinor = sumOf((r) => r.packingMinor);
  const totalGstMinor = sumOf((r) => r.gstMinor);

  const costReason = COST_REASONS.find((r) => skus.some((row) => row.reason === r)) ?? null;
  const reason: ProfitUnavailableReason | null =
    skus.length === 0
      ? "missing_item_data"
      : (costReason ??
        (anyFlag
          ? (financeReason ?? "sku_mismatch")
          : isReturned && returnTreatment === null
            ? "return_unmarked"
            : financeReason));

  const byType = new Map<string, bigint>();
  for (const tx of active) addToMap(byType, tx.transactionType, tx.totalAmountMinor);

  return {
    currency,
    isReturned,
    returnTreatment: isReturned ? returnTreatment : null,
    productChecks,
    netByTransactionType: currency === null ? [] : mapToNamedAmounts(byType, currency),
    skus,
    unattributedNetMinor: hasUnattributed && currency !== null ? unattributedSum : null,
    amazonNetMinor: finance.netSettlementMinor,
    totalCogsMinor,
    totalPackingMinor,
    totalGstMinor,
    totalProfitMinor:
      reason === null &&
      finance.netSettlementMinor !== null &&
      totalCogsMinor !== null &&
      totalPackingMinor !== null &&
      totalGstMinor !== null
        ? finance.netSettlementMinor - totalCogsMinor - totalPackingMinor - totalGstMinor
        : null,
    reason,
  };
}

/** Order-level cost and profit for the Finance list, from the same per-SKU computation. */
export function toOrderCostAndProfit(profit: OrderProfit): OrderCostAndProfit {
  const totalCostMinor =
    profit.totalCogsMinor !== null &&
    profit.totalPackingMinor !== null &&
    profit.totalGstMinor !== null
      ? profit.totalCogsMinor + profit.totalPackingMinor + profit.totalGstMinor
      : null;
  return {
    // SKU costs are stored in INR only (upsertSkuCost); null amounts still show "Not available".
    currency: "INR",
    totalCogsMinor: profit.totalCogsMinor,
    totalPackagingMinor: profit.totalPackingMinor,
    totalGstMinor: profit.totalGstMinor,
    totalCostMinor,
    netProfitMinor: profit.totalProfitMinor,
    profitUnavailableReason: profit.reason,
    missingCostSkus: profit.skus
      .filter((row) => row.sku !== null && row.reason !== null && COST_REASONS.includes(row.reason))
      .map((row) => row.sku as string),
  };
}

/** Sum of Amazon's root lines minus Amazon's net total, for one transaction. */
export interface TransactionReconciliation {
  transactionId: string;
  totalMinor: bigint;
  /** Sum of `breakdowns/` root lines (null when Amazon returned none). */
  summaryLinesMinor: bigint | null;
  /** Sum of `items/<n>/` root lines (null when Amazon returned none). */
  itemLinesMinor: bigint | null;
  summaryDifferenceMinor: bigint | null;
  itemDifferenceMinor: bigint | null;
}

export function reconcileTransaction(tx: FinTransactionWithBreakdowns): TransactionReconciliation {
  const sum = (
    predicate: (line: FinTransactionWithBreakdowns["breakdownLines"][number]) => boolean,
  ) => {
    const roots = tx.breakdownLines.filter(predicate);
    return roots.length === 0 ? null : roots.reduce((total, line) => total + line.amountMinor, 0n);
  };
  const summaryLinesMinor = sum(
    (line) => line.parentId === null && line.path.startsWith("breakdowns/"),
  );
  const itemLinesMinor = sum(isItemRoot);
  return {
    transactionId: tx.transactionId,
    totalMinor: tx.totalAmountMinor,
    summaryLinesMinor,
    itemLinesMinor,
    summaryDifferenceMinor:
      summaryLinesMinor === null ? null : summaryLinesMinor - tx.totalAmountMinor,
    itemDifferenceMinor: itemLinesMinor === null ? null : itemLinesMinor - tx.totalAmountMinor,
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
  reconciliations: TransactionReconciliation[];
  profit: OrderProfit;
  /** Saved seller inputs for the order's SKUs (absent SKU = nothing entered). */
  skuCosts: Map<string, SkuCostLookup>;
}

/** The seller's recovered/lost mark for a returned order, or null when not marked. */
export async function getOrderCostTreatment(
  db: Database,
  sellerAccountId: string,
  amazonOrderId: string,
): Promise<ReturnCostTreatment | null> {
  const [row] = await db
    .select({ treatment: orderCostTreatments.treatment })
    .from(orderCostTreatments)
    .where(
      and(
        eq(orderCostTreatments.sellerAccountId, sellerAccountId),
        eq(orderCostTreatments.amazonOrderId, amazonOrderId),
      ),
    )
    .limit(1);
  return toTreatment(row?.treatment);
}

/** Saves the seller's recovered/lost mark for an order; null removes the mark. */
export async function setOrderCostTreatment(
  db: Database,
  sellerAccountId: string,
  amazonOrderId: string,
  treatment: ReturnCostTreatment | null,
): Promise<void> {
  const [order] = await db
    .select({ id: orders.id })
    .from(orders)
    .where(
      and(eq(orders.sellerAccountId, sellerAccountId), eq(orders.amazonOrderId, amazonOrderId)),
    )
    .limit(1);
  if (!order) {
    throw new Error("Order not found");
  }
  if (treatment === null) {
    await db
      .delete(orderCostTreatments)
      .where(
        and(
          eq(orderCostTreatments.sellerAccountId, sellerAccountId),
          eq(orderCostTreatments.amazonOrderId, amazonOrderId),
        ),
      );
    return;
  }
  await db
    .insert(orderCostTreatments)
    .values({ sellerAccountId, amazonOrderId, treatment })
    .onConflictDoUpdate({
      target: [orderCostTreatments.sellerAccountId, orderCostTreatments.amazonOrderId],
      set: { treatment, updatedAt: new Date() },
    });
}

function toTreatment(value: string | undefined): ReturnCostTreatment | null {
  return value === "recovered" || value === "lost" ? value : null;
}

/**
 * Loads Finances API transactions, grouped summary, reconciliation and per-SKU profit for one
 * order.
 */
export async function getOrderFinanceDetail(
  db: Database,
  sellerAccountId: string,
  amazonOrderId: string,
  items: readonly OrderCostItemInput[],
): Promise<OrderFinanceDetail> {
  const transactions = await listOrderFinTransactions(db, sellerAccountId, amazonOrderId);
  const skus = [...new Set(items.map((item) => item.sku?.trim()).filter((s): s is string => !!s))];
  const [costRows, returnTreatment] = await Promise.all([
    skus.length > 0
      ? db
          .select()
          .from(skuCosts)
          .where(and(eq(skuCosts.sellerAccountId, sellerAccountId), inArray(skuCosts.sku, skus)))
      : Promise.resolve([]),
    getOrderCostTreatment(db, sellerAccountId, amazonOrderId),
  ]);

  const summary = summarizeTransactionBreakdowns(transactions);
  const costMap = new Map<string, SkuCostLookup>(costRows.map((row) => [row.sku, row]));
  const profit = computeOrderProfit({
    items,
    transactions,
    finance: summary,
    skuCosts: costMap,
    returnTreatment,
  });
  return {
    summary,
    transactions,
    reconciliations: transactions.map(reconcileTransaction),
    profit,
    skuCosts: costMap,
  };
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

  const [itemRows, txRows, costRows, treatmentRows] = await Promise.all([
    db
      .select({
        orderId: orderItems.orderId,
        sku: orderItems.sku,
        asin: orderItems.asin,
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
    db
      .select()
      .from(orderCostTreatments)
      .where(
        and(
          inArray(orderCostTreatments.sellerAccountId, sellerIds),
          inArray(orderCostTreatments.amazonOrderId, amazonOrderIds),
        ),
      ),
  ]);
  const treatments = new Map(
    treatmentRows.map((row) => [`${row.sellerAccountId}\0${row.amazonOrderId}`, row.treatment]),
  );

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
    const entry = { sku: item.sku, asin: item.asin, quantityOrdered: item.quantityOrdered };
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
    const orderKey = `${order.sellerAccountId}\0${order.amazonOrderId}`;
    const txs = txsByOrderKey.get(orderKey) ?? [];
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
            totalGstMinor: null,
            totalCostMinor: null,
            netProfitMinor: null,
            profitUnavailableReason: "not_applicable" as const,
            missingCostSkus: [],
          }
        : toOrderCostAndProfit(
            computeOrderProfit({
              items,
              transactions: txs,
              finance,
              skuCosts: costMap,
              returnTreatment: toTreatment(treatments.get(orderKey)),
            }),
          );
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
