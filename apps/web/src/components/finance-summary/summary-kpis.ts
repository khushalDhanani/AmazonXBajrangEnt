import type { StoredFinancialSummary } from "@amazonxbaj/db";
import { IST_OFFSET_MS } from "@amazonxbaj/shared";

export type KpiUnavailableReason = "not_synced" | "not_reported" | "currency_mismatch";

export type MonthlyKpiValue =
  | { status: "available"; amountMinor: bigint; currency: "INR" }
  | { status: "unavailable"; reason: KpiUnavailableReason };

export interface MonthlySummaryKpis {
  earnings: MonthlyKpiValue;
  serviceChargesAndFees: MonthlyKpiValue;
  deductionsAndWithholdings: MonthlyKpiValue;
  netProceeds: MonthlyKpiValue;
}

const KNOWN_EARNINGS_GROUP = "EARNINGS";
const KNOWN_FEES_GROUP = "AMAZON_SERVICE_CHARGES_AND_FEES";

function sumInrAmounts(
  items: readonly { amountMinor: bigint; currency: string }[],
): MonthlyKpiValue {
  if (items.length === 0) {
    return { status: "unavailable", reason: "not_reported" };
  }
  if (items.some((item) => item.currency !== "INR")) {
    return { status: "unavailable", reason: "currency_mismatch" };
  }
  return {
    status: "available",
    amountMinor: items.reduce((sum, item) => sum + item.amountMinor, 0n),
    currency: "INR",
  };
}

/**
 * Aggregates Amazon's account-level monthly summary into four top-level KPIs using depth-0
 * breakdown groups only, avoiding any double counting of nested child lines.
 */
export function computeMonthlySummaryKpis(
  summaries: readonly StoredFinancialSummary[],
): MonthlySummaryKpis {
  if (summaries.length === 0) {
    const notSynced: MonthlyKpiValue = { status: "unavailable", reason: "not_synced" };
    return {
      earnings: notSynced,
      serviceChargesAndFees: notSynced,
      deductionsAndWithholdings: notSynced,
      netProceeds: notSynced,
    };
  }

  const topLevelLines = summaries.flatMap((summary) =>
    summary.lines.filter((line) => line.depth === 0),
  );

  return {
    earnings: sumInrAmounts(
      topLevelLines.filter((line) => line.breakdownType === KNOWN_EARNINGS_GROUP),
    ),
    serviceChargesAndFees: sumInrAmounts(
      topLevelLines.filter((line) => line.breakdownType === KNOWN_FEES_GROUP),
    ),
    deductionsAndWithholdings: sumInrAmounts(
      topLevelLines.filter(
        (line) =>
          line.breakdownType !== KNOWN_EARNINGS_GROUP && line.breakdownType !== KNOWN_FEES_GROUP,
      ),
    ),
    netProceeds: sumInrAmounts(
      summaries.map((summary) => ({
        amountMinor: summary.netProceedsMinor,
        currency: summary.currency,
      })),
    ),
  };
}

/** Returns the current calendar month (YYYY-MM) in Asia/Kolkata. */
export function currentIstMonth(now: Date = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 7);
}

/** Shifts a YYYY-MM string by `deltaMonths` using UTC calendar math. */
export function shiftMonth(ym: string, deltaMonths: number): string {
  const [yearStr, monthStr] = ym.split("-");
  const year = Number(yearStr);
  const monthIndex = Number(monthStr) - 1;
  const shifted = new Date(Date.UTC(year, monthIndex + deltaMonths, 1));
  return shifted.toISOString().slice(0, 7);
}

/** Collects sorted unique years (newest first) across current, selected, and synced months. */
export function buildSelectableYears(
  selectedMonth: string,
  syncedMonths: readonly string[],
  currentMonth: string,
): number[] {
  const years = new Set<number>([
    Number(currentMonth.slice(0, 4)),
    Number(selectedMonth.slice(0, 4)),
  ]);
  for (const month of syncedMonths) {
    const y = Number(month.slice(0, 4));
    if (Number.isInteger(y)) years.add(y);
  }
  return [...years].sort((a, b) => b - a);
}
