import { and, asc, count, desc, eq, gte, ilike, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import type { Database } from "./db.ts";
import { listOrderFinTransactions, type FinTransactionWithBreakdowns } from "./finances.ts";
import { type OrdersSyncStatus } from "./order-queries.ts";
import {
  finBreakdownLines,
  finTransactions,
  orderCostTreatments,
  orderItemCostTreatments,
  orderItems,
  orderReturns,
  orders,
  sellerAccounts,
  skuCostVersions,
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
 * with no transactions, or Amazon's GST lines are incomplete (a product charge with no Tax line, a
 * fee with no Tax child, or a non-zero transaction with no item lines).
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
  | "tax_lines_missing"
  | "not_applicable";

export type GstMode = "inclusive" | "exclusive";
export type ReturnCostTreatment = "recovered" | "lost";

export interface OrderCostItemInput {
  /** The stored order item's ID, carried into its ProductCheck. */
  orderItemId?: string;
  /** Amazon's order item ID; per-item return marks are keyed by it. */
  amazonOrderItemId?: string;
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

/** One return event from the returns reports (order_returns); quantity null = not reported. */
export interface ReportedReturn {
  sku: string;
  quantity: number | null;
}

/** The seller's mark for one order item; `returnedQuantity` is their count when reports have none. */
export interface ItemCostTreatment {
  treatment: ReturnCostTreatment;
  returnedQuantity: number | null;
}

/** How returns affect one order item's charged costs. */
export interface ItemReturnState {
  orderItemId: string | null;
  amazonOrderItemId: string | null;
  sku: string | null;
  quantityOrdered: number | null;
  /** Returned units from the returns reports; null when the reports give no count. */
  reportedQuantity: number | null;
  /**
   * Units treated as returned: the reports, else the seller's count, else every unit when only an
   * order-level mark exists. Null when unknown.
   */
  returnedQuantity: number | null;
  /** The item's own mark, else the order-level mark. */
  treatment: ReturnCostTreatment | null;
  itemTreatment: ItemCostTreatment | null;
  /** True when profit waits for the seller: a returned count or a recovered/lost mark. */
  needsMark: boolean;
  /** Units whose COGS, packing and GST are charged: kept units, plus returned units marked lost. */
  chargedQuantity: number | null;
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
  /** GST already inside COGS + packing (inclusive mode); credited as input GST, not deducted again. */
  gstIncludedMinor: bigint | null;
  /** Amazon output GST + fee GST (negative = input credit) - purchase GST. Negative carries forward. */
  netGstPayableMinor: bigint | null;
  /** Amazon's TCS lines; claimable through the GST cash ledger, so added back to profit. */
  tcsMinor: bigint | null;
  gstRateBp: number | null;
  gstMode: GstMode | null;
  returnTreatment: ReturnCostTreatment | null;
  profitMinor: bigint | null;
  reason: ProfitUnavailableReason | null;
}

export interface OrderProfit {
  currency: string | null;
  isReturned: boolean;
  /** The order-level mark (applies to items without their own mark). */
  returnTreatment: ReturnCostTreatment | null;
  /** Per order item return state, in item order (empty when the order is not returned). */
  itemReturns: ItemReturnState[];
  productChecks: ProductCheck[];
  /** Amazon net per transaction type (e.g. sale and refund as separate rows), active only. */
  netByTransactionType: NamedBreakdownAmount[];
  skus: SkuProfitRow[];
  /**
   * Order-level charges: Amazon item lines without a ProductContext SKU, plus transactions without
   * item lines, on an order with several SKUs. Per-SKU profit excludes them; the order total
   * includes them. Null when there are none, or when the order has one SKU (they are then that
   * SKU's), never a defaulted zero.
   */
  unattributedNetMinor: bigint | null;
  amazonNetMinor: bigint | null;
  totalCogsMinor: bigint | null;
  totalPackingMinor: bigint | null;
  totalGstMinor: bigint | null;
  /** Order-wide net GST payable, including order-level (no SKU) fee GST. */
  netGstPayableMinor: bigint | null;
  /** Order-wide TCS (Amazon's sign), excluded from profit. */
  tcsMinor: bigint | null;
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
 * IDs of `DEFERRED_RELEASED` transactions explicitly linked, through a RELEASE_TRANSACTION_ID
 * related identifier, to a release transaction that is present. Any other deferred row is kept,
 * even when other rows are RELEASED.
 */
export function supersededFinTransactionIds(
  transactions: readonly FinTransactionWithBreakdowns[],
): Set<string> {
  const txIds = new Set(transactions.map((tx) => tx.transactionId));
  const superseded = new Set<string>();
  for (const tx of transactions) {
    if (tx.transactionStatus !== "DEFERRED_RELEASED") continue;
    const releasedPresent = relatedIdentifierValues(tx, "RELEASE_TRANSACTION_ID").some(
      (id) => id !== tx.transactionId && txIds.has(id),
    );
    if (releasedPresent) superseded.add(tx.transactionId);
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

function itemPrefix(line: FinTransactionWithBreakdowns["breakdownLines"][number]): string {
  return line.path.split("/", 2).join("/");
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
  const orderAsins = new Set(items.map((item) => item.asin?.trim() || null));
  for (const product of financeProducts) {
    if (matched.has(product)) continue;
    // Amazon sends some lines (e.g. ServiceFee postage) with the order item's ASIN and no SKU;
    // they are the order's own lines, already counted for its SKU or as order-level charges.
    if (product.sku === null && orderAsins.has(product.asin)) continue;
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

function itemReturnStates(
  items: readonly OrderCostItemInput[],
  isReturned: boolean,
  returns: readonly ReportedReturn[],
  orderTreatment: ReturnCostTreatment | null,
  itemTreatments: ReadonlyMap<string, ItemCostTreatment>,
): ItemReturnState[] {
  // Returned units per SKU from the reports; null when any event for the SKU has no count.
  const remaining = new Map<string, number | null>();
  for (const ret of returns) {
    const previous = remaining.has(ret.sku) ? (remaining.get(ret.sku) ?? null) : 0;
    remaining.set(
      ret.sku,
      previous === null || ret.quantity === null ? null : previous + ret.quantity,
    );
  }
  return items.map((item) => {
    const sku = item.sku?.trim() || null;
    const ordered = item.quantityOrdered;
    const itemTreatment =
      item.amazonOrderItemId === undefined
        ? null
        : (itemTreatments.get(item.amazonOrderItemId) ?? null);
    let reportedQuantity: number | null = 0;
    if (!isReturned) {
      reportedQuantity = 0;
    } else if (sku !== null && remaining.has(sku)) {
      const left = remaining.get(sku) ?? null;
      if (left === null || ordered === null) {
        reportedQuantity = null;
      } else {
        // Several items with one SKU share the SKU's returned units in item order.
        reportedQuantity = Math.min(left, ordered);
        remaining.set(sku, left - reportedQuantity);
      }
    } else {
      // Reports exist but not for this SKU: none of it came back. A Refund alone gives no count.
      reportedQuantity = returns.length > 0 ? 0 : null;
    }
    const returnedQuantity =
      reportedQuantity ??
      itemTreatment?.returnedQuantity ??
      (orderTreatment !== null && itemTreatment === null ? ordered : null);
    const treatment = itemTreatment?.treatment ?? orderTreatment;
    const returned = returnedQuantity === null ? null : Math.min(returnedQuantity, ordered ?? 0);
    const needsMark = returned === null || (returned > 0 && treatment === null);
    const chargedQuantity =
      ordered === null || returned === null || needsMark
        ? null
        : ordered - returned + (treatment === "lost" ? returned : 0);
    return {
      orderItemId: item.orderItemId ?? null,
      amazonOrderItemId: item.amazonOrderItemId ?? null,
      sku,
      quantityOrdered: ordered,
      reportedQuantity,
      returnedQuantity,
      treatment,
      itemTreatment,
      needsMark,
      chargedQuantity,
    };
  });
}

/** GST terms read from Amazon's `items/` lines (never the duplicate `breakdowns/` copy). */
interface GstTerms {
  outputTaxMinor: bigint;
  feeTaxMinor: bigint;
  tcsMinor: bigint;
}

/**
 * Per-SKU and order profit (cash basis, input GST claimed):
 * Amazon net - COGS - packing - purchase GST paid on top (exclusive mode) - net GST payable, with
 * TCS added back (claimable). Net GST payable = Amazon output Tax + fee Tax (each fee's `Tax`
 * child, negative = input credit) - purchase GST, where purchase GST is `(COGS + packing) * rate`
 * (exclusive) or `(COGS + packing) * rate / (1 + rate)` (inclusive). Order-level lines with no
 * SKU on a multi-SKU order stay out of SKU rows and count in the order total only. Costs are charged per order item for its kept units plus its returned units marked
 * "lost"; returned units marked "recovered" are not charged. A returned item needs a returned
 * count (from the returns reports or the seller) and a mark. On a one-SKU order the SKU's Amazon
 * net is the order's settlement total, so SKU and order profit agree. Profit is derived only from
 * posted transactions with complete, agreeing data; otherwise it is null and `reason` says why.
 */
export function computeOrderProfit(input: {
  items: readonly OrderCostItemInput[];
  transactions: readonly FinTransactionWithBreakdowns[];
  finance: Pick<OrderFinanceSummary, "status" | "currency" | "netSettlementMinor">;
  skuCosts: ReadonlyMap<string, SkuCostLookup>;
  /** The order-level mark; items without their own mark use it. */
  returnTreatment: ReturnCostTreatment | null;
  /** Per-item marks keyed by Amazon order item ID. */
  itemTreatments?: ReadonlyMap<string, ItemCostTreatment>;
  /** The order's rows in the returns reports (order_returns). */
  returns: readonly ReportedReturn[];
}): OrderProfit {
  const { items, finance, returnTreatment } = input;
  const active = activeFinTransactions(input.transactions);
  const currency = finance.currency;
  // Either source counts: the returns report can arrive before the refund posts to Finances.
  const isReturned =
    input.returns.length > 0 || active.some((tx) => tx.transactionType === "Refund");
  const itemReturns = itemReturnStates(
    items,
    isReturned,
    input.returns,
    returnTreatment,
    input.itemTreatments ?? new Map(),
  );
  const productChecks = compareProducts(items, active, finance.status);
  const notApplicable = finance.status === "not_applicable";
  const flagged = new Set(
    productChecks.filter((c) => c.issue !== null).flatMap((c) => [c.orderSku, c.financeSku]),
  );
  const anyFlag = productChecks.some((c) => c.issue !== null);

  const distinctSkus = new Set(items.map((item) => item.sku?.trim() || null));
  const onlySku =
    distinctSkus.size === 1 && !distinctSkus.has(null) ? ([...distinctSkus][0] ?? null) : null;

  let unattributedSum = 0n;
  let hasUnattributed = false;
  const netBySku = new Map<string, bigint>();
  // Keyed by SKU; null = order-level. On a one-SKU order every line is that SKU's.
  const gstByKey = new Map<string | null, GstTerms>();
  let taxLinesMissing = false;
  for (const tx of active) {
    const roots = tx.breakdownLines.filter(isItemRoot);
    if (roots.length === 0) {
      unattributedSum += tx.totalAmountMinor;
      hasUnattributed = true;
      if (tx.totalAmountMinor !== 0n) taxLinesMissing = true;
      continue;
    }
    const childrenOf = (id: string) => tx.breakdownLines.filter((line) => line.parentId === id);
    const taxedItems = new Set(roots.filter((r) => r.breakdownType === "Tax").map(itemPrefix));
    for (const root of roots) {
      const key = onlySku ?? root.sku;
      const terms = gstByKey.get(key) ?? { outputTaxMinor: 0n, feeTaxMinor: 0n, tcsMinor: 0n };
      gstByKey.set(key, terms);
      if (root.breakdownType === "Tax") terms.outputTaxMinor += root.amountMinor;
      if (root.breakdownType === "TaxCollectedAtSource") terms.tcsMinor += root.amountMinor;
      if (root.breakdownType === "ProductCharges" && !taxedItems.has(itemPrefix(root))) {
        taxLinesMissing = true;
      }
      if (root.breakdownType === "AmazonFees") {
        const fees = childrenOf(root.id);
        if (fees.length === 0) taxLinesMissing = true;
        for (const fee of fees) {
          // The Tax child's own amount; its IGST/CGST children are a split of it, not extra.
          const taxes = childrenOf(fee.id).filter((line) => line.breakdownType === "Tax");
          if (taxes.length === 0) taxLinesMissing = true;
          for (const tax of taxes) terms.feeTaxMinor += tax.amountMinor;
        }
      }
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
  // One SKU: every line is that SKU's, and its net is Amazon's settlement total.
  if (onlySku !== null && active.length > 0 && finance.netSettlementMinor !== null) {
    netBySku.set(onlySku, finance.netSettlementMinor);
  }
  const orderLevelMinor =
    onlySku === null && hasUnattributed && currency !== null ? unattributedSum : null;

  const order: (string | null)[] = [];
  const bySku = new Map<
    string | null,
    { quantity: number | null; charged: number | null; returns: ItemReturnState[] }
  >();
  for (const state of itemReturns) {
    const entry = bySku.get(state.sku);
    if (!entry) {
      order.push(state.sku);
      bySku.set(state.sku, {
        quantity: state.quantityOrdered,
        charged: state.chargedQuantity,
        returns: [state],
      });
      continue;
    }
    entry.quantity =
      entry.quantity === null || state.quantityOrdered === null
        ? null
        : entry.quantity + state.quantityOrdered;
    entry.charged =
      entry.charged === null || state.chargedQuantity === null
        ? null
        : entry.charged + state.chargedQuantity;
    entry.returns.push(state);
  }

  const settlementReason: ProfitUnavailableReason | null =
    finance.status === "posted"
      ? finance.netSettlementMinor === null
        ? "finance_unavailable"
        : null
      : finance.status;
  const financeReason: ProfitUnavailableReason | null =
    taxLinesMissing && (settlementReason === null || settlementReason === "deferred")
      ? "tax_lines_missing"
      : settlementReason;
  const gstOf = (terms: GstTerms | undefined, purchaseGstMinor: bigint | null) =>
    terms === undefined || purchaseGstMinor === null || taxLinesMissing
      ? null
      : terms.outputTaxMinor + terms.feeTaxMinor - purchaseGstMinor;

  const skus: SkuProfitRow[] = order.map((sku) => {
    const entry = bySku.get(sku);
    const quantity = entry?.quantity ?? null;
    const needsMark = entry?.returns.some((state) => state.needsMark) ?? false;
    const cost = sku === null ? undefined : input.skuCosts.get(sku);
    const usableCost = cost && (currency === null || cost.currency === currency) ? cost : undefined;
    const gstMode =
      usableCost?.gstMode === "inclusive" || usableCost?.gstMode === "exclusive"
        ? usableCost.gstMode
        : null;
    const gstRateBp = usableCost?.gstRateBp ?? null;
    const charged =
      sku === null || entry?.charged === null || entry?.charged === undefined
        ? null
        : BigInt(entry.charged);

    const cogsMinor: bigint | null =
      charged !== null && usableCost?.cogsMinor != null ? charged * usableCost.cogsMinor : null;
    const packingMinor: bigint | null =
      charged !== null && usableCost?.packagingMinor != null
        ? charged * usableCost.packagingMinor
        : null;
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

    const returnedTreatments = new Set(
      (entry?.returns ?? [])
        .filter((state) => (state.returnedQuantity ?? 0) > 0)
        .map((state) => state.treatment),
    );
    const amazonNetMinor = sku === null ? null : (netBySku.get(sku) ?? null);
    const terms = sku === null ? undefined : gstByKey.get(sku);
    const netGstPayableMinor = gstOf(terms, gstIncludedMinor ?? gstMinor);
    const tcsMinor = terms === undefined ? null : terms.tcsMinor;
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
                    : needsMark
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
      netGstPayableMinor,
      tcsMinor,
      gstRateBp,
      gstMode,
      returnTreatment: returnedTreatments.size === 1 ? ([...returnedTreatments][0] ?? null) : null,
      profitMinor:
        reason === null &&
        amazonNetMinor !== null &&
        cogsMinor !== null &&
        packingMinor !== null &&
        gstMinor !== null &&
        netGstPayableMinor !== null &&
        tcsMinor !== null
          ? amazonNetMinor - cogsMinor - packingMinor - gstMinor - netGstPayableMinor - tcsMinor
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
  const totalPurchaseGstMinor = sumOf((r) => r.gstIncludedMinor ?? r.gstMinor);
  const orderTerms: GstTerms = { outputTaxMinor: 0n, feeTaxMinor: 0n, tcsMinor: 0n };
  for (const terms of gstByKey.values()) {
    orderTerms.outputTaxMinor += terms.outputTaxMinor;
    orderTerms.feeTaxMinor += terms.feeTaxMinor;
    orderTerms.tcsMinor += terms.tcsMinor;
  }
  const netGstPayableMinor =
    active.length === 0 || currency === null ? null : gstOf(orderTerms, totalPurchaseGstMinor);
  const tcsMinor = active.length === 0 || currency === null ? null : orderTerms.tcsMinor;

  const anyNeedsMark = itemReturns.some((state) => state.needsMark);
  const costReason = COST_REASONS.find((r) => skus.some((row) => row.reason === r)) ?? null;
  const reason: ProfitUnavailableReason | null = notApplicable
    ? "not_applicable"
    : skus.length === 0
      ? "missing_item_data"
      : (costReason ??
        (anyFlag
          ? (financeReason ?? "sku_mismatch")
          : anyNeedsMark
            ? "return_unmarked"
            : financeReason));

  const byType = new Map<string, bigint>();
  for (const tx of active) addToMap(byType, tx.transactionType, tx.totalAmountMinor);

  const costsAndNet =
    finance.netSettlementMinor !== null &&
    totalCogsMinor !== null &&
    totalPackingMinor !== null &&
    totalGstMinor !== null &&
    netGstPayableMinor !== null &&
    tcsMinor !== null
      ? finance.netSettlementMinor -
        totalCogsMinor -
        totalPackingMinor -
        totalGstMinor -
        netGstPayableMinor -
        tcsMinor
      : null;

  return {
    currency,
    isReturned,
    returnTreatment: isReturned ? returnTreatment : null,
    itemReturns: isReturned ? itemReturns : [],
    productChecks,
    netByTransactionType: currency === null ? [] : mapToNamedAmounts(byType, currency),
    skus,
    unattributedNetMinor: orderLevelMinor,
    amazonNetMinor: finance.netSettlementMinor,
    totalCogsMinor,
    totalPackingMinor,
    totalGstMinor,
    netGstPayableMinor,
    tcsMinor,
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
  /** The cost version each SKU uses for this order (in force at its purchase date). */
  skuCosts: Map<string, SkuCostLookup>;
  /** The SKUs' current costs, which a save replaces (they can differ for older orders). */
  currentSkuCosts: Map<string, SkuCostLookup>;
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

/**
 * Saves the seller's recovered/lost mark for one order item; null removes it (the item then uses
 * the order-level mark). `returnedQuantity` is the seller's count of returned units, used only
 * when the returns reports give none.
 */
export async function setOrderItemCostTreatment(
  db: Database,
  sellerAccountId: string,
  amazonOrderId: string,
  amazonOrderItemId: string,
  treatment: ReturnCostTreatment | null,
  returnedQuantity: number | null,
): Promise<void> {
  if (returnedQuantity !== null && (!Number.isInteger(returnedQuantity) || returnedQuantity < 0)) {
    throw new Error("Returned quantity must be a whole number, zero or more");
  }
  const [item] = await db
    .select({ id: orderItems.id })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(
      and(
        eq(orders.sellerAccountId, sellerAccountId),
        eq(orders.amazonOrderId, amazonOrderId),
        eq(orderItems.amazonOrderItemId, amazonOrderItemId),
      ),
    )
    .limit(1);
  if (!item) {
    throw new OrderNotFoundError();
  }
  const key = and(
    eq(orderItemCostTreatments.sellerAccountId, sellerAccountId),
    eq(orderItemCostTreatments.amazonOrderId, amazonOrderId),
    eq(orderItemCostTreatments.amazonOrderItemId, amazonOrderItemId),
  );
  if (treatment === null) {
    await db.delete(orderItemCostTreatments).where(key);
    return;
  }
  await db
    .insert(orderItemCostTreatments)
    .values({ sellerAccountId, amazonOrderId, amazonOrderItemId, treatment, returnedQuantity })
    .onConflictDoUpdate({
      target: [
        orderItemCostTreatments.sellerAccountId,
        orderItemCostTreatments.amazonOrderId,
        orderItemCostTreatments.amazonOrderItemId,
      ],
      set: { treatment, returnedQuantity, updatedAt: new Date() },
    });
}

/** A returned order whose profit waits for a recovered/lost mark on at least one item. */
export interface OrderAwaitingReturnMark {
  id: string;
  amazonOrderId: string;
  createdTime: Date;
  /** The items still waiting; `returnedQuantity` is null when no report or seller count exists. */
  items: { sku: string | null; quantityOrdered: number | null; returnedQuantity: number | null }[];
}

/**
 * Returned orders (a returns-report row or a Refund transaction) with an item that still needs a
 * recovered/lost mark, newest first. Uses the same profit logic as the order page.
 */
export async function listOrdersAwaitingReturnMark(
  db: Database,
  sellerAccountId: string,
): Promise<OrderAwaitingReturnMark[]> {
  const candidates = await db
    .select({
      id: orders.id,
      amazonOrderId: orders.amazonOrderId,
      createdTime: orders.createdTime,
      fulfillmentStatus: orders.fulfillmentStatus,
    })
    .from(orders)
    .where(
      and(
        eq(orders.sellerAccountId, sellerAccountId),
        or(
          sql`exists (select 1 from ${orderReturns} where ${orderReturns.sellerAccountId} = ${orders.sellerAccountId}
            and ${orderReturns.amazonOrderId} = ${orders.amazonOrderId})`,
          sql`exists (select 1 from ${finTransactions} where ${finTransactions.sellerAccountId} = ${orders.sellerAccountId}
            and ${finTransactions.amazonOrderId} = ${orders.amazonOrderId}
            and ${finTransactions.transactionType} = 'Refund')`,
        ),
      ),
    )
    .orderBy(desc(orders.createdTime));

  const waiting: OrderAwaitingReturnMark[] = [];
  // shortcut: one full finance detail per returned order (a few queries each); fine for tens of
  // returns, move to a set-based query if returns reach the hundreds.
  for (const order of candidates) {
    const items = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
    const detail = await getOrderFinanceDetail(
      db,
      sellerAccountId,
      order.amazonOrderId,
      items.map((item) => ({
        orderItemId: item.id,
        amazonOrderItemId: item.amazonOrderItemId,
        sku: item.sku,
        asin: item.asin,
        quantityOrdered: item.quantityOrdered,
      })),
      order.fulfillmentStatus,
    );
    const needing = detail.profit.itemReturns.filter((state) => state.needsMark);
    if (needing.length === 0) continue;
    waiting.push({
      id: order.id,
      amazonOrderId: order.amazonOrderId,
      createdTime: order.createdTime,
      items: needing.map((state) => ({
        sku: state.sku,
        quantityOrdered: state.quantityOrdered,
        returnedQuantity: state.returnedQuantity,
      })),
    });
  }
  return waiting;
}

/** Why an order has no profit figure: its reason, with deferred split by whether an estimate exists. */
export type DataQualityGroup =
  Exclude<ProfitUnavailableReason, "deferred"> | "deferred_estimate" | "deferred_no_estimate";

/** An order with no profit figure, in the one group its profit reason puts it in. */
export interface OrderWithoutProfit {
  id: string;
  amazonOrderId: string;
  createdTime: Date;
  skus: string[];
  group: DataQualityGroup;
}

/**
 * Every order of the seller with no profit figure, newest first, grouped by the same reason the
 * order page shows (one group per order).
 */
export async function listOrdersWithoutProfit(
  db: Database,
  sellerAccountId: string,
): Promise<OrderWithoutProfit[]> {
  const candidates = await db
    .select({
      id: orders.id,
      amazonOrderId: orders.amazonOrderId,
      createdTime: orders.createdTime,
      fulfillmentStatus: orders.fulfillmentStatus,
    })
    .from(orders)
    .where(eq(orders.sellerAccountId, sellerAccountId))
    .orderBy(desc(orders.createdTime), asc(orders.id));

  const result: OrderWithoutProfit[] = [];
  // shortcut: one full finance detail per order (a few queries each); fine for hundreds of orders,
  // move to a set-based query when the page gets slow.
  for (const order of candidates) {
    const items = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
    const { profit } = await getOrderFinanceDetail(
      db,
      sellerAccountId,
      order.amazonOrderId,
      items.map((item) => ({
        orderItemId: item.id,
        amazonOrderItemId: item.amazonOrderItemId,
        sku: item.sku,
        asin: item.asin,
        quantityOrdered: item.quantityOrdered,
      })),
      order.fulfillmentStatus,
    );
    if (profit.reason === null) continue;
    result.push({
      id: order.id,
      amazonOrderId: order.amazonOrderId,
      createdTime: order.createdTime,
      skus: [...new Set(items.map((item) => item.sku).filter((sku): sku is string => !!sku))],
      group:
        profit.reason !== "deferred"
          ? profit.reason
          : profit.estimatedProfitMinor === null
            ? "deferred_no_estimate"
            : "deferred_estimate",
    });
  }
  return result;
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
  const [transactions, currentRows, versionRows, purchase, returnTreatment, itemMarks, returnRows] =
    await Promise.all([
      listOrderFinTransactions(db, sellerAccountId, amazonOrderId),
      skus.length > 0
        ? db
            .select()
            .from(skuCosts)
            .where(and(eq(skuCosts.sellerAccountId, sellerAccountId), inArray(skuCosts.sku, skus)))
        : Promise.resolve([]),
      skus.length > 0
        ? db
            .select()
            .from(skuCostVersions)
            .where(
              and(
                eq(skuCostVersions.sellerAccountId, sellerAccountId),
                inArray(skuCostVersions.sku, skus),
              ),
            )
            .orderBy(asc(skuCostVersions.effectiveFrom), asc(skuCostVersions.createdAt))
        : Promise.resolve([]),
      db
        .select({ createdTime: orders.createdTime })
        .from(orders)
        .where(
          and(eq(orders.sellerAccountId, sellerAccountId), eq(orders.amazonOrderId, amazonOrderId)),
        )
        .limit(1),
      getOrderCostTreatment(db, sellerAccountId, amazonOrderId),
      db
        .select()
        .from(orderItemCostTreatments)
        .where(
          and(
            eq(orderItemCostTreatments.sellerAccountId, sellerAccountId),
            eq(orderItemCostTreatments.amazonOrderId, amazonOrderId),
          ),
        ),
      db
        .select({ sku: orderReturns.sku, quantity: orderReturns.quantity })
        .from(orderReturns)
        .where(
          and(
            eq(orderReturns.sellerAccountId, sellerAccountId),
            eq(orderReturns.amazonOrderId, amazonOrderId),
          ),
        ),
    ]);

  const currentMap = new Map<string, SkuCostLookup>(currentRows.map((row) => [row.sku, row]));
  const costMap = costVersionsAt(versionRows, purchase[0]?.createdTime ?? null);
  const itemTreatments = new Map<string, ItemCostTreatment>();
  for (const mark of itemMarks) {
    const treatment = toTreatment(mark.treatment);
    if (treatment !== null) {
      itemTreatments.set(mark.amazonOrderItemId, {
        treatment,
        returnedQuantity: mark.returnedQuantity,
      });
    }
  }

  const summary = summarizeOrderFinances(transactions, fulfillmentStatus);
  const profit = computeOrderProfit({
    items,
    transactions,
    finance: summary,
    skuCosts: costMap,
    returnTreatment,
    itemTreatments,
    returns: returnRows,
  });
  return {
    summary,
    transactions,
    reconciliations: transactions.map(reconcileTransaction),
    profit,
    skuCosts: costMap,
    currentSkuCosts: currentMap,
    supersededTransactionIds: supersededFinTransactionIds(transactions),
  };
}

/**
 * The cost version each SKU uses for an order bought at `purchasedAt`: the latest version in
 * force then, or the SKU's first version for orders bought before it. `versions` must be sorted by
 * effective date.
 */
export function costVersionsAt(
  versions: readonly (SkuCostLookup & { effectiveFrom: Date })[],
  purchasedAt: Date | null,
): Map<string, SkuCostLookup> {
  const chosen = new Map<string, SkuCostLookup>();
  for (const version of versions) {
    const effective =
      purchasedAt === null || version.effectiveFrom.getTime() <= purchasedAt.getTime();
    if (!chosen.has(version.sku) || effective) {
      chosen.set(version.sku, version);
    }
  }
  return chosen;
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
