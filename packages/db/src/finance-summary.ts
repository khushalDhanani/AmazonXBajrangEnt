import { and, asc, count, desc, eq, gte, ilike, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import type { Database } from "./db.ts";
import { listOrderFinTransactions, type FinTransactionWithBreakdowns } from "./finances.ts";
import { type OrdersSyncStatus } from "./order-queries.ts";
import {
  finBreakdownLines,
  finTransactions,
  orderCostTreatments,
  orderItems,
  orderReturns,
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
 * currency, the saved cost is in a different currency than the order, or the order is cancelled
 * with no transactions.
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
  | "currency_mismatch"
  | "not_applicable";

export type GstMode = "inclusive" | "exclusive";
export type ReturnCostTreatment = "recovered" | "lost";

export interface OrderCostItemInput {
  /** The stored order item's ID, carried into its ProductCheck. */
  orderItemId?: string;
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
  /** The Orders API item this check is for; null for a Finances-only product. */
  orderItemId: string | null;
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
  /**
   * Profit from a deferred (not yet released) settlement, computed the same way. Null unless the
   * only thing missing for a profit figure is the release; never counted in totals.
   */
  estimatedProfitMinor: bigint | null;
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

function relatedIdentifierValues(tx: FinTransactionWithBreakdowns, name: string): string[] {
  if (!Array.isArray(tx.relatedIdentifiers)) return [];
  const values: string[] = [];
  for (const entry of tx.relatedIdentifiers) {
    if (typeof entry !== "object" || entry === null) continue;
    const { relatedIdentifierName, relatedIdentifierValue } = entry as {
      relatedIdentifierName?: unknown;
      relatedIdentifierValue?: unknown;
    };
    if (relatedIdentifierName === name && typeof relatedIdentifierValue === "string") {
      values.push(relatedIdentifierValue);
    }
  }
  return values;
}

/**
 * IDs of `DEFERRED_RELEASED` transactions explicitly linked to a release transaction that is
 * present: the deferred row names it (RELEASE_TRANSACTION_ID) or it names the deferred row
 * (DEFERRED_TRANSACTION_ID). An unlinked deferred row is kept, even if other rows are RELEASED.
 */
export function supersededFinTransactionIds(
  transactions: readonly FinTransactionWithBreakdowns[],
): Set<string> {
  const txIds = new Set(transactions.map((tx) => tx.transactionId));
  const referencedAsDeferred = new Set(
    transactions
      .filter((tx) => tx.transactionStatus !== "DEFERRED_RELEASED")
      .flatMap((tx) => relatedIdentifierValues(tx, "DEFERRED_TRANSACTION_ID")),
  );
  const superseded = new Set<string>();
  for (const tx of transactions) {
    if (tx.transactionStatus !== "DEFERRED_RELEASED") continue;
    const releasedPresent = relatedIdentifierValues(tx, "RELEASE_TRANSACTION_ID").some(
      (id) => id !== tx.transactionId && txIds.has(id),
    );
    if (releasedPresent || referencedAsDeferred.has(tx.transactionId)) {
      superseded.add(tx.transactionId);
    }
  }
  return superseded;
}

/** Drops superseded `DEFERRED_RELEASED` rows so a matured settlement is counted once. */
export function activeFinTransactions(
  transactions: readonly FinTransactionWithBreakdowns[],
): FinTransactionWithBreakdowns[] {
  const superseded = supersededFinTransactionIds(transactions);
  return transactions.filter((tx) => !superseded.has(tx.transactionId));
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
 * net settlement. Superseded `DEFERRED_RELEASED` rows (explicitly linked to a present release) are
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

/**
 * Order-level finance summary. A cancelled order with no Finances transactions is
 * "not_applicable" (no settlement is expected), never "pending".
 */
export function summarizeOrderFinances(
  transactions: readonly FinTransactionWithBreakdowns[],
  fulfillmentStatus: string | null,
): OrderFinanceSummary {
  const summary = summarizeTransactionBreakdowns(transactions);
  return transactions.length === 0 && fulfillmentStatus === "CANCELLED"
    ? { ...summary, status: "not_applicable" }
    : summary;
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
  "currency_mismatch",
  "finance_unavailable",
];

function compareProducts(
  items: readonly OrderCostItemInput[],
  active: readonly FinTransactionWithBreakdowns[],
  financeStatus: OrderFinanceStatus,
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
    const orderItemId = item.orderItemId ?? null;
    if (active.length === 0) {
      return {
        orderItemId,
        orderSku,
        orderAsin,
        financeSku: null,
        financeAsin: null,
        issue:
          financeStatus === "not_applicable"
            ? "No Finances transactions (order cancelled)"
            : "No Finances transactions synced yet",
      };
    }
    const match =
      financeProducts.find((p) => orderSku !== null && p.sku === orderSku) ??
      financeProducts.find((p) => orderAsin !== null && p.asin === orderAsin);
    if (!match) {
      return {
        orderItemId,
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
      orderItemId,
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
      orderItemId: null,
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
  /** True when the returns reports (order_returns) hold at least one return for the order. */
  hasReportedReturn: boolean;
}): OrderProfit {
  const { items, finance, returnTreatment } = input;
  const active = activeFinTransactions(input.transactions);
  const currency = finance.currency;
  // Either source counts: the returns report can arrive before the refund posts to Finances.
  const isReturned =
    input.hasReportedReturn || active.some((tx) => tx.transactionType === "Refund");
  const productChecks = compareProducts(items, active, finance.status);
  const notApplicable = finance.status === "not_applicable";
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
    const reason: ProfitUnavailableReason | null = notApplicable
      ? "not_applicable"
      : sku === null || quantity === null
        ? "missing_item_data"
        : cost && !usableCost
          ? "currency_mismatch"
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
  const reason: ProfitUnavailableReason | null = notApplicable
    ? "not_applicable"
    : skus.length === 0
      ? "missing_item_data"
      : (costReason ??
        (anyFlag
          ? (financeReason ?? "sku_mismatch")
          : isReturned && returnTreatment === null
            ? "return_unmarked"
            : financeReason));

  const byType = new Map<string, bigint>();
  for (const tx of active) addToMap(byType, tx.transactionType, tx.totalAmountMinor);

  const costsAndNet =
    finance.netSettlementMinor !== null &&
    totalCogsMinor !== null &&
    totalPackingMinor !== null &&
    totalGstMinor !== null
      ? finance.netSettlementMinor - totalCogsMinor - totalPackingMinor - totalGstMinor
      : null;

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
    totalProfitMinor: reason === null ? costsAndNet : null,
    estimatedProfitMinor: reason === "deferred" ? costsAndNet : null,
    reason,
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
export async function getPendingFinancesCount(
  db: Database,
  sellerAccountId?: string,
): Promise<number> {
  const pendingSql = sql`${orders.fulfillmentStatus} IS DISTINCT FROM 'CANCELLED'
    AND NOT EXISTS (
      SELECT 1 FROM "fin_transactions"
      WHERE "fin_transactions"."seller_account_id" = "orders"."seller_account_id"
        AND "fin_transactions"."amazon_order_id" = "orders"."amazon_order_id"
    )`;
  const where = sellerAccountId
    ? and(eq(orders.sellerAccountId, sellerAccountId), pendingSql)
    : pendingSql;
  const [row] = await db.select({ total: count() }).from(orders).where(where);
  return row?.total ?? 0;
}

export interface OrderFinanceDetail {
  summary: OrderFinanceSummary;
  transactions: FinTransactionWithBreakdowns[];
  reconciliations: TransactionReconciliation[];
  profit: OrderProfit;
  /** Saved seller inputs for the order's SKUs (absent SKU = nothing entered). */
  skuCosts: Map<string, SkuCostLookup>;
  /** Transactions excluded from net and profit as superseded deferred rows. */
  supersededTransactionIds: Set<string>;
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

/** Thrown when the order does not exist for the seller account. */
export class OrderNotFoundError extends Error {
  constructor() {
    super("Order not found");
    this.name = "OrderNotFoundError";
  }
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
    throw new OrderNotFoundError();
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
  fulfillmentStatus: string | null,
): Promise<OrderFinanceDetail> {
  const skus = [...new Set(items.map((item) => item.sku?.trim()).filter((s): s is string => !!s))];
  const [transactions, costRows, returnTreatment, reportedReturns] = await Promise.all([
    listOrderFinTransactions(db, sellerAccountId, amazonOrderId),
    skus.length > 0
      ? db
          .select()
          .from(skuCosts)
          .where(and(eq(skuCosts.sellerAccountId, sellerAccountId), inArray(skuCosts.sku, skus)))
      : Promise.resolve([]),
    getOrderCostTreatment(db, sellerAccountId, amazonOrderId),
    db
      .select({ id: orderReturns.id })
      .from(orderReturns)
      .where(
        and(
          eq(orderReturns.sellerAccountId, sellerAccountId),
          eq(orderReturns.amazonOrderId, amazonOrderId),
        ),
      )
      .limit(1),
  ]);

  const summary = summarizeOrderFinances(transactions, fulfillmentStatus);
  const costMap = new Map<string, SkuCostLookup>(costRows.map((row) => [row.sku, row]));
  const profit = computeOrderProfit({
    items,
    transactions,
    finance: summary,
    skuCosts: costMap,
    returnTreatment,
    hasReportedReturn: reportedReturns.length > 0,
  });
  return {
    summary,
    transactions,
    reconciliations: transactions.map(reconcileTransaction),
    profit,
    skuCosts: costMap,
    supersededTransactionIds: supersededFinTransactionIds(transactions),
  };
}

export type FinanceFilterStatus = "all" | "settled" | "pending";

export interface FinanceOrdersQuery {
  sellerAccountId?: string;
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
  if (query.sellerAccountId) conditions.push(eq(orders.sellerAccountId, query.sellerAccountId));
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
      displayStatus: orders.displayStatus,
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
        unclassifiedTotals: [],
      },
    };
  }

  const orderIds = orderRows.map((o) => o.id);
  const amazonOrderIds = [...new Set(orderRows.map((o) => o.amazonOrderId))];
  const sellerIds = [...new Set(orderRows.map((o) => o.sellerAccountId))];

  const [itemRows, txRows] = await Promise.all([
    db
      .select({
        orderId: orderItems.orderId,
        sku: orderItems.sku,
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

  const itemsByOrderId = new Map<string, { sku: string | null }[]>();
  for (const item of itemRows) {
    const arr = itemsByOrderId.get(item.orderId);
    if (arr) arr.push(item);
    else itemsByOrderId.set(item.orderId, [item]);
  }

  const allRows: FinanceOrderRow[] = orderRows.map((order) => {
    const items = itemsByOrderId.get(order.id) ?? [];
    const txs = txsByOrderKey.get(`${order.sellerAccountId}\0${order.amazonOrderId}`) ?? [];
    const finance = summarizeOrderFinances(txs, order.fulfillmentStatus);
    const skus = [...new Set(items.map((i) => i.sku?.trim()).filter((s): s is string => !!s))];
    return {
      ...order,
      skus,
      finance,
    };
  });

  const filterStatus = query.financeStatus ?? "all";
  const filtered = allRows.filter((row) => {
    switch (filterStatus) {
      case "settled":
        return row.finance.status === "posted" || row.finance.status === "deferred";
      case "pending":
        return row.finance.status === "pending";
      default:
        return true;
    }
  });

  let postedOrdersCount = 0;
  let deferredOrdersCount = 0;
  let pendingOrdersCount = 0;
  let deferredNetMinor = 0n;
  let deferredCurrency: string | null = null;
  let deferredUnsummable = false;
  let productChargesMinor: bigint | null = null;
  let taxMinor: bigint | null = null;
  let tcsMinor: bigint | null = null;
  let amazonFeesMinor: bigint | null = null;
  let promoRebatesMinor: bigint | null = null;
  let otherChargesMinor: bigint | null = null;
  let netSettlementMinor = 0n;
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

    // A bucket no posted order had lines for stays null, never a defaulted zero.
    const f = row.finance;
    if (f.productChargesMinor !== null) {
      productChargesMinor = (productChargesMinor ?? 0n) + f.productChargesMinor;
    }
    if (f.taxMinor !== null) taxMinor = (taxMinor ?? 0n) + f.taxMinor;
    if (f.tcsMinor !== null) tcsMinor = (tcsMinor ?? 0n) + f.tcsMinor;
    if (f.amazonFeesMinor !== null) amazonFeesMinor = (amazonFeesMinor ?? 0n) + f.amazonFeesMinor;
    if (f.promoRebatesMinor !== null) {
      promoRebatesMinor = (promoRebatesMinor ?? 0n) + f.promoRebatesMinor;
    }
    if (f.otherChargesMinor !== null) {
      otherChargesMinor = (otherChargesMinor ?? 0n) + f.otherChargesMinor;
    }
    netSettlementMinor += row.finance.netSettlementMinor;
  }

  const resolvedCurrency = postedOrdersCount > 0 && !mixedCurrency ? aggCurrency : null;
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
      unclassifiedTotals: [...unclassifiedMap.values()].sort(
        (a, b) =>
          a.breakdownType.localeCompare(b.breakdownType) || a.currency.localeCompare(b.currency),
      ),
    },
  };
}

/** Finances sync status for seller accounts; accounts never synced have null fields. */
export async function listFinancesSyncStatus(
  db: Database,
  sellerAccountId?: string,
): Promise<OrdersSyncStatus[]> {
  const baseQuery = db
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
    );
  const filtered = sellerAccountId
    ? baseQuery.where(eq(sellerAccounts.id, sellerAccountId))
    : baseQuery;
  return filtered.orderBy(asc(sellerAccounts.createdAt));
}
