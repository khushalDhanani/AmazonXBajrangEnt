import { asc, eq } from "drizzle-orm";
import type { Database } from "./db.ts";
import { finBreakdownLines, finTransactions } from "./schema.ts";

export type SettlementStatus =
  "Pending" | "Processing" | "Deferred" | "Released" | "Disbursed" | "Failed" | "Unknown";

export interface SettlementRecord {
  settlementId: string;
  identifierType: "SETTLEMENT_ID" | "FINANCIAL_EVENT_GROUP_ID";
  periodStart: Date;
  periodEnd: Date;
  totalCreditsMinor: bigint;
  totalDeductionsMinor: bigint;
  netSettlementMinor: bigint;
  currency: string;
  status: SettlementStatus;
  transactionCount: number;
}

export interface SettlementTransactionDetail {
  id: string;
  transactionId: string;
  amazonOrderId: string | null;
  transactionType: string;
  transactionStatus: string | null;
  description: string | null;
  postedDate: Date;
  totalAmountMinor: bigint;
  currency: string;
}

export interface SettlementBreakdownBucket {
  label: string;
  amountMinor: bigint;
}

export interface SettlementDetail {
  summary: SettlementRecord;
  credits: SettlementBreakdownBucket[];
  deductions: SettlementBreakdownBucket[];
  transactions: SettlementTransactionDetail[];
}

interface RelatedIdentifierEntry {
  relatedIdentifierName?: unknown;
  relatedIdentifierValue?: unknown;
}

function extractSettlementIdentifier(
  relatedIdentifiers: unknown,
): { settlementId: string; identifierType: "SETTLEMENT_ID" | "FINANCIAL_EVENT_GROUP_ID" } | null {
  if (!Array.isArray(relatedIdentifiers)) return null;
  for (const entry of relatedIdentifiers as RelatedIdentifierEntry[]) {
    const name =
      typeof entry?.relatedIdentifierName === "string" ? entry.relatedIdentifierName.trim() : "";
    const value =
      typeof entry?.relatedIdentifierValue === "string" ? entry.relatedIdentifierValue.trim() : "";
    if (!value) continue;
    if (name === "SETTLEMENT_ID" || name === "FINANCIAL_EVENT_GROUP_ID") {
      return { settlementId: value, identifierType: name };
    }
  }
  return null;
}

function deriveSettlementStatus(statuses: readonly (string | null)[]): SettlementStatus {
  const normalized = new Set(statuses.map((s) => (s ?? "").trim().toUpperCase()).filter(Boolean));
  if (normalized.size === 0) return "Unknown";
  if (normalized.has("DEFERRED")) return "Deferred";
  if (normalized.size === 1 && normalized.has("RELEASED")) return "Released";
  return "Unknown";
}

function selectRootLines(
  lines: readonly (typeof finBreakdownLines.$inferSelect)[],
): (typeof finBreakdownLines.$inferSelect)[] {
  const topLevel = lines.filter((line) => line.parentId === null);
  const itemRoots = topLevel.filter((line) => line.path.startsWith("items/"));
  return itemRoots.length > 0 ? itemRoots : topLevel;
}

function classifyCreditOrDeduction(
  tx: typeof finTransactions.$inferSelect,
  lines: readonly (typeof finBreakdownLines.$inferSelect)[],
  credits: Map<string, bigint>,
  deductions: Map<string, bigint>,
): void {
  const roots = selectRootLines(lines);
  if (roots.length === 0) {
    if (tx.totalAmountMinor >= 0n) {
      const key = tx.transactionType === "Refund" ? "Other credits" : "Other credits";
      credits.set(key, (credits.get(key) ?? 0n) + tx.totalAmountMinor);
    } else {
      const key = tx.transactionType === "Refund" ? "Refunds" : "Other adjustments";
      deductions.set(key, (deductions.get(key) ?? 0n) + tx.totalAmountMinor);
    }
    return;
  }

  for (const line of roots) {
    const type = line.breakdownType;
    const amt = line.amountMinor;
    if (amt >= 0n) {
      let bucket = "Other credits";
      if (type === "ProductCharges") bucket = "Product sales";
      else if (type === "ShippingCharges" || type === "ShippingCredit") bucket = "Shipping credits";
      else if (type === "PromotionalRebates" || type === "PromoRebates")
        bucket = "Promotional credits";
      else if (type === "Reimbursement") bucket = "Reimbursements";
      credits.set(bucket, (credits.get(bucket) ?? 0n) + amt);
    } else {
      let bucket = "Other adjustments";
      if (tx.transactionType === "Refund" && type === "ProductCharges") bucket = "Refunds";
      else if (type === "AmazonFees") bucket = "Referral, closing & fulfilment fees";
      else if (type === "Tax" || type === "TaxCollectedAtSource") bucket = "Taxes";
      deductions.set(bucket, (deductions.get(bucket) ?? 0n) + amt);
    }
  }
}

/**
 * Lists settlement records ONLY from `fin_transactions` that carry an explicit Amazon
 * `SETTLEMENT_ID` or `FINANCIAL_EVENT_GROUP_ID` in `relatedIdentifiers`. Never derives
 * settlement IDs from `amazonOrderId` or fabricates settlement records from order totals.
 */
export async function listSettlements(
  db: Pick<Database, "select">,
  sellerAccountId: string,
): Promise<SettlementRecord[]> {
  const txRows = await db
    .select()
    .from(finTransactions)
    .where(eq(finTransactions.sellerAccountId, sellerAccountId))
    .orderBy(asc(finTransactions.postedDate), asc(finTransactions.transactionId));

  const groups = new Map<
    string,
    {
      identifierType: "SETTLEMENT_ID" | "FINANCIAL_EVENT_GROUP_ID";
      txs: (typeof finTransactions.$inferSelect)[];
    }
  >();

  for (const tx of txRows) {
    const extracted = extractSettlementIdentifier(tx.relatedIdentifiers);
    if (!extracted) continue;
    const existing = groups.get(extracted.settlementId);
    if (existing) {
      existing.txs.push(tx);
    } else {
      groups.set(extracted.settlementId, {
        identifierType: extracted.identifierType,
        txs: [tx],
      });
    }
  }

  if (groups.size === 0) return [];

  const breakdownRows = await db
    .select()
    .from(finBreakdownLines)
    .where(eq(finBreakdownLines.sellerAccountId, sellerAccountId))
    .orderBy(asc(finBreakdownLines.path), asc(finBreakdownLines.id));

  const linesByTx = new Map<string, (typeof finBreakdownLines.$inferSelect)[]>();
  for (const line of breakdownRows) {
    const list = linesByTx.get(line.finTransactionId);
    if (list) list.push(line);
    else linesByTx.set(line.finTransactionId, [line]);
  }

  const records: SettlementRecord[] = [];
  for (const [settlementId, group] of groups) {
    const firstTx = group.txs[0];
    if (!firstTx) continue;
    let periodStart = firstTx.postedDate;
    let periodEnd = firstTx.postedDate;
    let netSettlementMinor = 0n;
    let mixedCurrency = false;
    const currency = firstTx.currency;
    const creditsMap = new Map<string, bigint>();
    const deductionsMap = new Map<string, bigint>();

    for (const tx of group.txs) {
      if (tx.currency !== currency) mixedCurrency = true;
      if (tx.postedDate < periodStart) periodStart = tx.postedDate;
      if (tx.postedDate > periodEnd) periodEnd = tx.postedDate;
      netSettlementMinor += tx.totalAmountMinor;
      classifyCreditOrDeduction(tx, linesByTx.get(tx.id) ?? [], creditsMap, deductionsMap);
    }

    if (mixedCurrency) continue;

    let totalCreditsMinor = 0n;
    for (const amt of creditsMap.values()) totalCreditsMinor += amt;
    let totalDeductionsMinor = 0n;
    for (const amt of deductionsMap.values()) totalDeductionsMinor += amt;

    records.push({
      settlementId,
      identifierType: group.identifierType,
      periodStart,
      periodEnd,
      totalCreditsMinor,
      totalDeductionsMinor,
      netSettlementMinor,
      currency,
      status: deriveSettlementStatus(group.txs.map((t) => t.transactionStatus)),
      transactionCount: group.txs.length,
    });
  }

  return records.sort((a, b) => b.periodEnd.getTime() - a.periodEnd.getTime());
}

/**
 * Loads one settlement's credits, deductions, and underlying Amazon transactions by its
 * explicit `SETTLEMENT_ID` or `FINANCIAL_EVENT_GROUP_ID`. Returns null if not found.
 */
export async function getSettlementDetail(
  db: Pick<Database, "select">,
  sellerAccountId: string,
  settlementId: string,
): Promise<SettlementDetail | null> {
  const txRows = await db
    .select()
    .from(finTransactions)
    .where(eq(finTransactions.sellerAccountId, sellerAccountId))
    .orderBy(asc(finTransactions.postedDate), asc(finTransactions.transactionId));

  const matchingTxs = txRows.filter(
    (tx) => extractSettlementIdentifier(tx.relatedIdentifiers)?.settlementId === settlementId,
  );
  if (matchingTxs.length === 0) return null;

  const firstTx = matchingTxs[0];
  if (!firstTx) return null;
  const extracted = extractSettlementIdentifier(firstTx.relatedIdentifiers);
  if (!extracted) return null;

  const breakdownRows = await db
    .select()
    .from(finBreakdownLines)
    .where(eq(finBreakdownLines.sellerAccountId, sellerAccountId))
    .orderBy(asc(finBreakdownLines.path), asc(finBreakdownLines.id));

  const linesByTx = new Map<string, (typeof finBreakdownLines.$inferSelect)[]>();
  for (const line of breakdownRows) {
    const list = linesByTx.get(line.finTransactionId);
    if (list) list.push(line);
    else linesByTx.set(line.finTransactionId, [line]);
  }

  const creditsMap = new Map<string, bigint>();
  const deductionsMap = new Map<string, bigint>();
  let periodStart = firstTx.postedDate;
  let periodEnd = firstTx.postedDate;
  let netSettlementMinor = 0n;

  for (const tx of matchingTxs) {
    if (tx.postedDate < periodStart) periodStart = tx.postedDate;
    if (tx.postedDate > periodEnd) periodEnd = tx.postedDate;
    netSettlementMinor += tx.totalAmountMinor;
    classifyCreditOrDeduction(tx, linesByTx.get(tx.id) ?? [], creditsMap, deductionsMap);
  }

  let totalCreditsMinor = 0n;
  for (const amt of creditsMap.values()) totalCreditsMinor += amt;
  let totalDeductionsMinor = 0n;
  for (const amt of deductionsMap.values()) totalDeductionsMinor += amt;

  return {
    summary: {
      settlementId,
      identifierType: extracted.identifierType,
      periodStart,
      periodEnd,
      totalCreditsMinor,
      totalDeductionsMinor,
      netSettlementMinor,
      currency: firstTx.currency,
      status: deriveSettlementStatus(matchingTxs.map((t) => t.transactionStatus)),
      transactionCount: matchingTxs.length,
    },
    credits: [...creditsMap.entries()].map(([label, amountMinor]) => ({ label, amountMinor })),
    deductions: [...deductionsMap.entries()].map(([label, amountMinor]) => ({
      label,
      amountMinor,
    })),
    transactions: matchingTxs.map((tx) => ({
      id: tx.id,
      transactionId: tx.transactionId,
      amazonOrderId: tx.amazonOrderId,
      transactionType: tx.transactionType,
      transactionStatus: tx.transactionStatus,
      description: tx.description,
      postedDate: tx.postedDate,
      totalAmountMinor: tx.totalAmountMinor,
      currency: tx.currency,
    })),
  };
}
