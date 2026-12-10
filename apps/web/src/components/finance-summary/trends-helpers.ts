import type { StoredFinancialSummary } from "@amazonxbaj/db";
import { formatBreakdownLabel } from "./breakdown-helpers";
import { computeMonthlySummaryKpis } from "./summary-kpis";

export interface CoverageInfo {
  periodStart: string;
  periodEnd: string;
  coveredDays: number;
  totalDays: number;
  isPartial: boolean;
}

/** Returns calendar days in the month of `periodStart` (YYYY-MM-01). */
export function daysInMonth(periodStart: string): number {
  const [yearStr, monthStr] = periodStart.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function getCoverageInfo(summaries: readonly StoredFinancialSummary[]): CoverageInfo | null {
  const first = summaries[0];
  if (!first) return null;
  const totalDays = daysInMonth(first.periodStart);
  const startMs = Date.parse(`${first.periodStart}T00:00:00Z`);
  const endMs = Date.parse(`${first.periodEnd}T00:00:00Z`);
  const coveredDays = Math.max(1, Math.round((endMs - startMs) / 86_400_000) + 1);
  return {
    periodStart: first.periodStart,
    periodEnd: first.periodEnd,
    coveredDays,
    totalDays,
    isPartial: coveredDays < totalDays,
  };
}

export type ComparisonMetricStatus =
  | {
      status: "available";
      currentMinor: bigint;
      previousMinor: bigint;
      diffMinor: bigint;
      /** Tenths of a percent (e.g. 125 = +12.5%), or null when previousMinor is 0n. */
      pctTenths: number | null;
      currency: "INR";
    }
  | {
      status: "unavailable";
      reason: "no_current" | "no_previous" | "not_reported" | "currency_mismatch";
      currentMinor: bigint | null;
      previousMinor: bigint | null;
    };

export interface MonthComparisons {
  currentMonthYm: string;
  previousMonthYm: string;
  currentCoverage: CoverageInfo | null;
  previousCoverage: CoverageInfo | null;
  coverageWarning: string | null;
  sales: ComparisonMetricStatus;
  amazonFees: ComparisonMetricStatus;
  advertising: ComparisonMetricStatus;
  netProceeds: ComparisonMetricStatus;
}

function sumLineByCode(
  summaries: readonly StoredFinancialSummary[],
  breakdownType: string,
): { amountMinor: bigint; currency: string } | "not_reported" | "currency_mismatch" {
  const matches = summaries.flatMap((s) =>
    s.lines.filter((l) => l.breakdownType === breakdownType),
  );
  if (matches.length === 0) return "not_reported";
  if (matches.some((m) => m.currency !== "INR")) return "currency_mismatch";
  return {
    amountMinor: matches.reduce((sum, m) => sum + m.amountMinor, 0n),
    currency: "INR",
  };
}

function sumNetProceeds(
  summaries: readonly StoredFinancialSummary[],
): { amountMinor: bigint; currency: string } | "not_reported" | "currency_mismatch" {
  if (summaries.length === 0) return "not_reported";
  if (summaries.some((s) => s.currency !== "INR")) return "currency_mismatch";
  return {
    amountMinor: summaries.reduce((sum, s) => sum + s.netProceedsMinor, 0n),
    currency: "INR",
  };
}

function computePctTenths(diffMinor: bigint, previousMinor: bigint): number | null {
  if (previousMinor === 0n) return null;
  const absPrev = previousMinor < 0n ? -previousMinor : previousMinor;
  // Round half-away-from-zero to 0.1% using BigInt arithmetic.
  const sign = diffMinor < 0n ? -1n : 1n;
  const absDiff = diffMinor < 0n ? -diffMinor : diffMinor;
  const roundedTenths = (absDiff * 1000n + absPrev / 2n) / absPrev;
  return Number(sign * roundedTenths);
}

function buildComparison(
  currentResult: ReturnType<typeof sumLineByCode>,
  previousResult: ReturnType<typeof sumLineByCode>,
  hasCurrentSummaries: boolean,
  hasPreviousSummaries: boolean,
  invertForExpenseMagnitude: boolean,
): ComparisonMetricStatus {
  const currentMinor = typeof currentResult === "object" ? currentResult.amountMinor : null;
  const previousMinor = typeof previousResult === "object" ? previousResult.amountMinor : null;

  if (!hasCurrentSummaries) {
    return { status: "unavailable", reason: "no_current", currentMinor: null, previousMinor };
  }
  if (!hasPreviousSummaries) {
    return { status: "unavailable", reason: "no_previous", currentMinor, previousMinor: null };
  }
  if (currentResult === "currency_mismatch" || previousResult === "currency_mismatch") {
    return { status: "unavailable", reason: "currency_mismatch", currentMinor, previousMinor };
  }
  if (currentResult === "not_reported" || previousResult === "not_reported") {
    return { status: "unavailable", reason: "not_reported", currentMinor, previousMinor };
  }

  const cur = invertForExpenseMagnitude
    ? currentResult.amountMinor < 0n
      ? -currentResult.amountMinor
      : currentResult.amountMinor
    : currentResult.amountMinor;
  const prev = invertForExpenseMagnitude
    ? previousResult.amountMinor < 0n
      ? -previousResult.amountMinor
      : previousResult.amountMinor
    : previousResult.amountMinor;
  const diffMinor = cur - prev;

  return {
    status: "available",
    currentMinor: currentResult.amountMinor,
    previousMinor: previousResult.amountMinor,
    diffMinor,
    pctTenths: computePctTenths(diffMinor, prev),
    currency: "INR",
  };
}

export function computeMonthComparisons(
  currentSummaries: readonly StoredFinancialSummary[],
  previousSummaries: readonly StoredFinancialSummary[],
  currentMonthYm: string,
  previousMonthYm: string,
): MonthComparisons {
  const currentCoverage = getCoverageInfo(currentSummaries);
  const previousCoverage = getCoverageInfo(previousSummaries);

  let coverageWarning: string | null = null;
  if (
    currentCoverage &&
    previousCoverage &&
    (currentCoverage.isPartial || previousCoverage.isPartial)
  ) {
    coverageWarning = `Coverage differs: ${currentMonthYm} covers ${currentCoverage.coveredDays} of ${currentCoverage.totalDays} days (${currentCoverage.periodStart} to ${currentCoverage.periodEnd}), while ${previousMonthYm} covers ${previousCoverage.coveredDays} of ${previousCoverage.totalDays} days.`;
  }

  const hasCur = currentSummaries.length > 0;
  const hasPrev = previousSummaries.length > 0;

  return {
    currentMonthYm,
    previousMonthYm,
    currentCoverage,
    previousCoverage,
    coverageWarning,
    sales: buildComparison(
      sumLineByCode(currentSummaries, "SALES"),
      sumLineByCode(previousSummaries, "SALES"),
      hasCur,
      hasPrev,
      false,
    ),
    amazonFees: buildComparison(
      sumLineByCode(currentSummaries, "AMAZON_FEES"),
      sumLineByCode(previousSummaries, "AMAZON_FEES"),
      hasCur,
      hasPrev,
      true,
    ),
    advertising: buildComparison(
      sumLineByCode(currentSummaries, "ADVERTISING"),
      sumLineByCode(previousSummaries, "ADVERTISING"),
      hasCur,
      hasPrev,
      true,
    ),
    netProceeds: buildComparison(
      sumNetProceeds(currentSummaries),
      sumNetProceeds(previousSummaries),
      hasCur,
      hasPrev,
      false,
    ),
  };
}

export interface MonthlyTrendPoint {
  periodStart: string;
  monthYm: string;
  shortLabel: string;
  isPartial: boolean;
  earningsMinor: bigint | null;
  deductionsMinor: bigint | null;
  netProceedsMinor: bigint | null;
}

const shortMonthFormatter = new Intl.DateTimeFormat("en-IN", {
  month: "short",
  year: "2-digit",
  timeZone: "UTC",
});

/**
 * Builds chronological trend points from actually synced months (never inventing missing months).
 * Deductions are expressed as positive magnitudes so earnings vs deductions share a positive axis.
 */
export function buildMonthlyTrendSeries(
  monthlyData: readonly { periodStart: string; summaries: readonly StoredFinancialSummary[] }[],
): MonthlyTrendPoint[] {
  const sorted = [...monthlyData]
    .filter((m) => m.summaries.length > 0)
    .sort((a, b) => a.periodStart.localeCompare(b.periodStart));

  return sorted.map(({ periodStart, summaries }) => {
    const kpis = computeMonthlySummaryKpis(summaries);
    const coverage = getCoverageInfo(summaries);

    const fees =
      kpis.serviceChargesAndFees.status === "available"
        ? kpis.serviceChargesAndFees.amountMinor
        : 0n;
    const otherDed =
      kpis.deductionsAndWithholdings.status === "available"
        ? kpis.deductionsAndWithholdings.amountMinor
        : 0n;
    const hasAnyDeduction =
      kpis.serviceChargesAndFees.status === "available" ||
      kpis.deductionsAndWithholdings.status === "available";
    const signedDeductions = fees + otherDed;
    const deductionsMagnitude = signedDeductions < 0n ? -signedDeductions : signedDeductions;

    return {
      periodStart,
      monthYm: periodStart.slice(0, 7),
      shortLabel: shortMonthFormatter.format(new Date(`${periodStart}T00:00:00Z`)),
      isPartial: coverage?.isPartial ?? false,
      earningsMinor: kpis.earnings.status === "available" ? kpis.earnings.amountMinor : null,
      deductionsMinor: hasAnyDeduction ? deductionsMagnitude : null,
      netProceedsMinor:
        kpis.netProceeds.status === "available" ? kpis.netProceeds.amountMinor : null,
    };
  });
}

export interface CategoryFeeBar {
  code: string;
  label: string;
  amountMinor: bigint;
  absMinor: bigint;
  sharePctTenths: number;
}

/**
 * Extracts category-wise fee and deduction lines (depth >= 1 under non-EARNINGS groups) for the
 * selected month's horizontal bar chart, sorted largest magnitude first.
 */
export function buildCategoryFeeBreakdown(
  summaries: readonly StoredFinancialSummary[],
): CategoryFeeBar[] {
  if (summaries.length === 0 || summaries.some((s) => s.currency !== "INR")) {
    return [];
  }

  const byCode = new Map<string, bigint>();
  for (const summary of summaries) {
    for (const line of summary.lines) {
      if (line.depth === 0 || line.path.startsWith("EARNINGS/")) continue;
      if (line.currency !== "INR") return [];
      byCode.set(line.breakdownType, (byCode.get(line.breakdownType) ?? 0n) + line.amountMinor);
    }
  }

  const entries = [...byCode.entries()]
    .map(([code, amountMinor]) => ({
      code,
      label: formatBreakdownLabel(code),
      amountMinor,
      absMinor: amountMinor < 0n ? -amountMinor : amountMinor,
    }))
    .filter((entry) => entry.absMinor > 0n)
    .sort((a, b) => (b.absMinor > a.absMinor ? 1 : b.absMinor < a.absMinor ? -1 : 0));

  const totalAbs = entries.reduce((sum, e) => sum + e.absMinor, 0n);
  if (totalAbs === 0n) return [];

  return entries.map((entry) => ({
    ...entry,
    sharePctTenths: Number((entry.absMinor * 1000n + totalAbs / 2n) / totalAbs),
  }));
}

export function formatPctTenths(pctTenths: number | null): string {
  if (pctTenths === null) return "N/A";
  const sign = pctTenths > 0 ? "+" : pctTenths < 0 ? "-" : "";
  const abs = Math.abs(pctTenths);
  const whole = Math.floor(abs / 10);
  const frac = abs % 10;
  return `${sign}${whole}.${frac}%`;
}
