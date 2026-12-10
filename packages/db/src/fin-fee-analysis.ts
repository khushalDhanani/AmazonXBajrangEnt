import { IST_OFFSET_MS } from "@amazonxbaj/shared";
import { and, asc, eq, gte, inArray, lt, type SQL } from "drizzle-orm";
import type { Database } from "./db.ts";
import { finBreakdownLines, finTransactions } from "./schema.ts";

export interface FeeAnalysisQuery {
  sellerAccountId: string;
  from?: string;
  to?: string;
  sku?: string;
}

export interface FeeTypeBreakdownRow {
  feeType: string;
  lineCount: number;
  amountMinor: bigint;
  sharePercent: string;
}

export interface FeeSkuBreakdownRow {
  sku: string | null;
  asin: string | null;
  transactionCount: number;
  baseFeesMinor: bigint;
  feeGstMinor: bigint;
  totalFeesMinor: bigint;
}

export interface FeeAnalysisResult {
  currency: string | null;
  totalFeesMinor: bigint | null;
  baseFeesMinor: bigint | null;
  feeGstMinor: bigint | null;
  transactionCount: number;
  byFeeType: FeeTypeBreakdownRow[];
  bySku: FeeSkuBreakdownRow[];
}

function istDayStartUtc(ymd: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const ms = Date.parse(`${ymd}T00:00:00.000Z`);
  if (Number.isNaN(ms)) return null;
  return new Date(ms - IST_OFFSET_MS);
}

function absBigInt(value: bigint): bigint {
  return value < 0n ? -value : value;
}

function formatSharePercent(part: bigint, total: bigint): string {
  if (total === 0n) return "0.0%";
  const bps = Number((absBigInt(part) * 1000n) / absBigInt(total));
  return `${(bps / 10).toFixed(1)}%`;
}

export async function getFeeAnalysis(
  db: Pick<Database, "select">,
  query: FeeAnalysisQuery,
): Promise<FeeAnalysisResult> {
  const conditions: SQL[] = [eq(finTransactions.sellerAccountId, query.sellerAccountId)];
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

  const txRows = await db
    .select({
      id: finTransactions.id,
      currency: finTransactions.currency,
    })
    .from(finTransactions)
    .where(and(...conditions));

  if (txRows.length === 0) {
    return {
      currency: null,
      totalFeesMinor: null,
      baseFeesMinor: null,
      feeGstMinor: null,
      transactionCount: 0,
      byFeeType: [],
      bySku: [],
    };
  }

  const txIds = txRows.map((t) => t.id);
  const breakdownRows = await db
    .select()
    .from(finBreakdownLines)
    .where(
      and(
        eq(finBreakdownLines.sellerAccountId, query.sellerAccountId),
        inArray(finBreakdownLines.finTransactionId, txIds),
      ),
    )
    .orderBy(asc(finBreakdownLines.path), asc(finBreakdownLines.id));

  const linesByTx = new Map<string, (typeof finBreakdownLines.$inferSelect)[]>();
  for (const line of breakdownRows) {
    const list = linesByTx.get(line.finTransactionId);
    if (list) list.push(line);
    else linesByTx.set(line.finTransactionId, [line]);
  }

  const skuFilter = query.sku?.trim().toLowerCase() || "";
  const feeTypeMap = new Map<string, { lineCount: number; amountMinor: bigint }>();
  const skuMap = new Map<
    string,
    {
      sku: string | null;
      asin: string | null;
      txIds: Set<string>;
      baseFeesMinor: bigint;
      feeGstMinor: bigint;
      totalFeesMinor: bigint;
    }
  >();

  const matchedTxIds = new Set<string>();
  let totalFeesMinor = 0n;
  let baseFeesMinor = 0n;
  let feeGstMinor = 0n;
  let currency: string | null = null;
  let mixedCurrency = false;

  for (const tx of txRows) {
    const lines = linesByTx.get(tx.id) ?? [];
    const topLevel = lines.filter((l) => l.parentId === null);
    const itemRoots = topLevel.filter((l) => l.path.startsWith("items/"));
    const roots = (itemRoots.length > 0 ? itemRoots : topLevel).filter(
      (l) => l.breakdownType === "AmazonFees",
    );

    for (const root of roots) {
      if (skuFilter && !(root.sku ?? "").toLowerCase().includes(skuFilter)) continue;

      if (currency === null) currency = root.currency;
      else if (currency !== root.currency) mixedCurrency = true;

      matchedTxIds.add(tx.id);
      totalFeesMinor += root.amountMinor;

      const children = lines.filter((l) => l.parentId === root.id);
      let rootBase = 0n;
      let rootGst = 0n;

      if (children.length > 0) {
        for (const child of children) {
          const entry = feeTypeMap.get(child.breakdownType) ?? { lineCount: 0, amountMinor: 0n };
          entry.lineCount += 1;
          entry.amountMinor += child.amountMinor;
          feeTypeMap.set(child.breakdownType, entry);

          if (child.breakdownType === "Tax") rootGst += child.amountMinor;
          else rootBase += child.amountMinor;
        }
      } else {
        const entry = feeTypeMap.get(root.breakdownType) ?? { lineCount: 0, amountMinor: 0n };
        entry.lineCount += 1;
        entry.amountMinor += root.amountMinor;
        feeTypeMap.set(root.breakdownType, entry);
        rootBase += root.amountMinor;
      }

      baseFeesMinor += rootBase;
      feeGstMinor += rootGst;

      const skuKey = root.sku ?? "__UNASSIGNED__";
      const skuEntry = skuMap.get(skuKey) ?? {
        sku: root.sku,
        asin: root.asin,
        txIds: new Set<string>(),
        baseFeesMinor: 0n,
        feeGstMinor: 0n,
        totalFeesMinor: 0n,
      };
      if (!skuEntry.asin && root.asin) skuEntry.asin = root.asin;
      skuEntry.txIds.add(tx.id);
      skuEntry.baseFeesMinor += rootBase;
      skuEntry.feeGstMinor += rootGst;
      skuEntry.totalFeesMinor += root.amountMinor;
      skuMap.set(skuKey, skuEntry);
    }
  }

  if (matchedTxIds.size === 0 || mixedCurrency || currency === null) {
    return {
      currency: null,
      totalFeesMinor: null,
      baseFeesMinor: null,
      feeGstMinor: null,
      transactionCount: matchedTxIds.size,
      byFeeType: [],
      bySku: [],
    };
  }

  const byFeeType: FeeTypeBreakdownRow[] = [...feeTypeMap.entries()]
    .map(([feeType, data]) => ({
      feeType,
      lineCount: data.lineCount,
      amountMinor: data.amountMinor,
      sharePercent: formatSharePercent(data.amountMinor, totalFeesMinor),
    }))
    .sort((a, b) => {
      const diff = absBigInt(b.amountMinor) - absBigInt(a.amountMinor);
      return diff === 0n ? a.feeType.localeCompare(b.feeType) : diff > 0n ? 1 : -1;
    });

  const bySku: FeeSkuBreakdownRow[] = [...skuMap.values()]
    .map((item) => ({
      sku: item.sku,
      asin: item.asin,
      transactionCount: item.txIds.size,
      baseFeesMinor: item.baseFeesMinor,
      feeGstMinor: item.feeGstMinor,
      totalFeesMinor: item.totalFeesMinor,
    }))
    .sort((a, b) => {
      const diff = absBigInt(b.totalFeesMinor) - absBigInt(a.totalFeesMinor);
      return diff === 0n ? (a.sku ?? "").localeCompare(b.sku ?? "") : diff > 0n ? 1 : -1;
    });

  return {
    currency,
    totalFeesMinor,
    baseFeesMinor,
    feeGstMinor,
    transactionCount: matchedTxIds.size,
    byFeeType,
    bySku,
  };
}
