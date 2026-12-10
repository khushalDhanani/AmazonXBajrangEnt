import type { StoredFinancialSummary } from "@amazonxbaj/db";
import { AlertTriangle, Minus, TrendingDown, TrendingUp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatINR, formatStoredAmount, NOT_AVAILABLE } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  buildCategoryFeeBreakdown,
  buildMonthlyTrendSeries,
  computeMonthComparisons,
  formatPctTenths,
  type ComparisonMetricStatus,
  type MonthlyTrendPoint,
} from "./trends-helpers";

function formatSignedDiff(diffMinor: bigint): string {
  if (diffMinor > 0n) return `+${formatINR(diffMinor)}`;
  return formatINR(diffMinor);
}

function ComparisonCard({
  title,
  metric,
  previousMonthYm,
  higherIsBetter,
}: {
  title: string;
  metric: ComparisonMetricStatus;
  previousMonthYm: string;
  higherIsBetter: boolean;
}) {
  if (metric.status === "unavailable") {
    const reasonText =
      metric.reason === "no_previous"
        ? `Previous month (${previousMonthYm}) is not synced.`
        : metric.reason === "no_current"
          ? "Selected month is not synced."
          : metric.reason === "currency_mismatch"
            ? "Non-INR currency cannot be compared."
            : "Not reported by Amazon in both periods.";
    return (
      <Card size="sm">
        <CardContent className="space-y-2">
          <span className="text-body font-medium text-muted-foreground">{title}</span>
          <p className="text-lead font-medium text-muted-foreground">{NOT_AVAILABLE}</p>
          <p className="text-caption text-muted-foreground">{reasonText}</p>
        </CardContent>
      </Card>
    );
  }

  const isPositiveDiff = metric.diffMinor > 0n;
  const isZeroDiff = metric.diffMinor === 0n;
  const toneClass = isZeroDiff
    ? "text-muted-foreground"
    : higherIsBetter
      ? isPositiveDiff
        ? "text-status-success-fg"
        : "text-status-danger-fg"
      : isPositiveDiff
        ? "text-status-warning-fg"
        : "text-status-success-fg";

  const Icon = isZeroDiff ? Minus : isPositiveDiff ? TrendingUp : TrendingDown;

  return (
    <Card size="sm">
      <CardContent className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-body font-medium text-muted-foreground">{title}</span>
          <span
            className={cn(
              "inline-flex items-center gap-1 text-caption font-semibold tabular-nums",
              toneClass,
            )}
          >
            <Icon aria-hidden="true" className="size-3.5" />
            {formatPctTenths(metric.pctTenths)}
          </span>
        </div>

        <p className="text-heading font-bold tracking-tight tabular-nums">
          {formatStoredAmount(metric.currentMinor, metric.currency)}
        </p>

        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-caption text-muted-foreground">
          <span className="tabular-nums">
            Prev ({previousMonthYm}): {formatStoredAmount(metric.previousMinor, metric.currency)}
          </span>
          <span className={cn("font-medium tabular-nums", toneClass)}>
            {formatSignedDiff(metric.diffMinor)}
          </span>
        </div>
      </CardContent>
    </Card>
  );
}

interface LineSeries {
  id: string;
  label: string;
  strokeClass: string;
  dotClass: string;
  values: (bigint | null)[];
}

function SvgLineChart({
  title,
  ariaLabel,
  points,
  series,
}: {
  title: string;
  ariaLabel: string;
  points: readonly MonthlyTrendPoint[];
  series: readonly LineSeries[];
}) {
  const width = 560;
  const height = 210;
  const padLeft = 56;
  const padRight = 18;
  const padTop = 16;
  const padBottom = 34;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const allValues = series.flatMap((s) =>
    s.values.filter((v): v is bigint => v !== null).map((v) => Number(v) / 100),
  );
  const rawMin = Math.min(0, ...allValues);
  const rawMax = Math.max(0, ...allValues);
  const span = rawMax - rawMin || 1;
  const minVal = rawMin;
  const maxVal = rawMax + span * 0.08;
  const range = maxVal - minVal || 1;

  const xAt = (idx: number) =>
    points.length <= 1 ? padLeft + plotW / 2 : padLeft + (idx / (points.length - 1)) * plotW;
  const yAt = (val: number) => padTop + ((maxVal - val) / range) * plotH;

  const yTicks = [minVal, minVal + range / 2, maxVal];

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-body font-medium">{title}</span>
        <div className="flex flex-wrap items-center gap-3 text-caption text-muted-foreground">
          {series.map((s) => (
            <span key={s.id} className="inline-flex items-center gap-1.5">
              <span className={cn("size-2.5 rounded-full", s.dotClass)} aria-hidden="true" />
              {s.label}
            </span>
          ))}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={ariaLabel}
        className="h-auto w-full overflow-visible"
      >
        <title>{ariaLabel}</title>
        {yTicks.map((tick, i) => {
          const y = yAt(tick);
          return (
            <g key={i}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={y}
                y2={y}
                className="stroke-chart-grid"
                strokeDasharray={tick === 0 ? undefined : "3 3"}
              />
              <text
                x={padLeft - 6}
                y={y + 4}
                textAnchor="end"
                className="fill-chart-axis text-[10px] tabular-nums"
              >
                {`₹${Math.round(tick).toLocaleString("en-IN")}`}
              </text>
            </g>
          );
        })}

        {series.map((s) => {
          const coords = s.values
            .map((v, idx) => (v === null ? null : { x: xAt(idx), y: yAt(Number(v) / 100), v }))
            .filter((c): c is { x: number; y: number; v: bigint } => c !== null);
          const pathD = coords
            .map((c, idx) => `${idx === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
            .join(" ");

          return (
            <g key={s.id}>
              {coords.length >= 2 ? (
                <path
                  d={pathD}
                  fill="none"
                  strokeWidth={2.25}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className={s.strokeClass}
                />
              ) : null}
              {coords.map((c, idx) => (
                <circle key={idx} cx={c.x} cy={c.y} r={3.5} className={s.dotClass}>
                  <title>{`${s.label}: ${formatINR(c.v)}`}</title>
                </circle>
              ))}
            </g>
          );
        })}

        {points.map((pt, idx) => (
          <text
            key={pt.periodStart}
            x={xAt(idx)}
            y={height - 10}
            textAnchor="middle"
            className="fill-chart-axis text-[10px]"
          >
            {pt.isPartial ? `${pt.shortLabel}*` : pt.shortLabel}
          </text>
        ))}
      </svg>
    </div>
  );
}

export function MonthlyTrendsSection({
  selectedMonthLabel,
  selectedMonthYm,
  previousMonthYm,
  selectedSummaries,
  previousSummaries,
  monthlyData,
}: {
  selectedMonthLabel: string;
  selectedMonthYm: string;
  previousMonthYm: string;
  selectedSummaries: readonly StoredFinancialSummary[];
  previousSummaries: readonly StoredFinancialSummary[];
  monthlyData: readonly { periodStart: string; summaries: readonly StoredFinancialSummary[] }[];
}) {
  const comparisons = computeMonthComparisons(
    selectedSummaries,
    previousSummaries,
    selectedMonthYm,
    previousMonthYm,
  );
  const trendPoints = buildMonthlyTrendSeries(monthlyData);
  const feeBars = buildCategoryFeeBreakdown(selectedSummaries);
  const maxFeeAbs = feeBars[0]?.absMinor ?? 0n;

  return (
    <section aria-labelledby="monthly-trends" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="monthly-trends" className="text-title font-semibold">
            Monthly trends
          </h2>
          <Badge variant="neutral">
            Selected: {selectedMonthLabel}
            {comparisons.currentCoverage
              ? ` (${comparisons.currentCoverage.periodStart} to ${comparisons.currentCoverage.periodEnd})`
              : ""}
          </Badge>
        </div>
        <span className="text-caption text-muted-foreground">
          Comparing {selectedMonthYm} vs {previousMonthYm}
        </span>
      </div>

      {comparisons.coverageWarning ? (
        <p
          role="status"
          className="flex items-start gap-2 rounded-lg border border-status-warning-border bg-status-warning-bg px-3 py-2 text-caption text-status-warning-fg"
        >
          <AlertTriangle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          <span>{comparisons.coverageWarning}</span>
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <ComparisonCard
          title="Sales growth"
          metric={comparisons.sales}
          previousMonthYm={previousMonthYm}
          higherIsBetter={true}
        />
        <ComparisonCard
          title="Amazon fee changes"
          metric={comparisons.amazonFees}
          previousMonthYm={previousMonthYm}
          higherIsBetter={false}
        />
        <ComparisonCard
          title="Advertising expenditure"
          metric={comparisons.advertising}
          previousMonthYm={previousMonthYm}
          higherIsBetter={false}
        />
        <ComparisonCard
          title="Net proceeds changes"
          metric={comparisons.netProceeds}
          previousMonthYm={previousMonthYm}
          higherIsBetter={true}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-lead">Earnings vs deductions</CardTitle>
            <CardDescription>
              Monthly Amazon-reported earnings and total deductions magnitude across synced months.
              {trendPoints.some((p) => p.isPartial) ? " (* Partial month)" : ""}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {trendPoints.length < 2 ? (
              <p className="py-8 text-center text-body text-muted-foreground">
                At least 2 synced months are needed to display a monthly trend.
              </p>
            ) : (
              <SvgLineChart
                title="INR per month"
                ariaLabel="Monthly earnings versus deductions line chart"
                points={trendPoints}
                series={[
                  {
                    id: "earnings",
                    label: "Earnings",
                    strokeClass: "stroke-chart-positive",
                    dotClass: "bg-chart-positive fill-chart-positive",
                    values: trendPoints.map((p) => p.earningsMinor),
                  },
                  {
                    id: "deductions",
                    label: "Deductions (abs)",
                    strokeClass: "stroke-chart-payout",
                    dotClass: "bg-chart-payout fill-chart-payout",
                    values: trendPoints.map((p) => p.deductionsMinor),
                  },
                ]}
              />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-lead">Net proceeds trend</CardTitle>
            <CardDescription>
              Monthly Amazon-reported net proceeds across COD and electronic accounts.
              {trendPoints.some((p) => p.isPartial) ? " (* Partial month)" : ""}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {trendPoints.length < 2 ? (
              <p className="py-8 text-center text-body text-muted-foreground">
                At least 2 synced months are needed to display a monthly trend.
              </p>
            ) : (
              <SvgLineChart
                title="INR per month"
                ariaLabel="Monthly net proceeds trend line chart"
                points={trendPoints}
                series={[
                  {
                    id: "net-proceeds",
                    label: "Net proceeds",
                    strokeClass: "stroke-chart-secondary",
                    dotClass: "bg-chart-secondary fill-chart-secondary",
                    values: trendPoints.map((p) => p.netProceedsMinor),
                  },
                ]}
              />
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-lead">
            Category-wise fee breakdown ({selectedMonthLabel})
          </CardTitle>
          <CardDescription>
            Horizontal comparison of Amazon fee and deduction categories for the selected month.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {feeBars.length === 0 ? (
            <p className="py-6 text-center text-body text-muted-foreground">
              No fee or deduction categories reported for {selectedMonthLabel}.
            </p>
          ) : (
            <div className="space-y-3" role="list" aria-label="Category-wise fee breakdown">
              {feeBars.map((bar) => {
                const widthPct =
                  maxFeeAbs > 0n ? Math.max(2, Number((bar.absMinor * 100n) / maxFeeAbs)) : 0;
                return (
                  <div key={bar.code} role="listitem" className="space-y-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 text-body">
                      <div className="flex items-baseline gap-2">
                        <span className="font-medium">{bar.label}</span>
                        <span className="font-mono text-caption text-muted-foreground">
                          {bar.code}
                        </span>
                      </div>
                      <div className="flex items-baseline gap-2 tabular-nums">
                        <span className="text-caption text-muted-foreground">
                          {(bar.sharePctTenths / 10).toFixed(1)}%
                        </span>
                        <span className="font-semibold text-status-danger-fg">
                          {formatINR(bar.amountMinor)}
                        </span>
                      </div>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-chart-payout"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
