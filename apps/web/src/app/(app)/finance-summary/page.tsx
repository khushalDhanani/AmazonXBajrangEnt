import {
  getFinancialSummaryMonth,
  getLatestFinancialBalances,
  listFinancialSummaryMonths,
} from "@amazonxbaj/db";
import { Info } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { BalancesSection } from "@/components/finance-summary/balances-section";
import { MonthSelector } from "@/components/finance-summary/month-selector";
import { MonthlyBreakdownSection } from "@/components/finance-summary/monthly-breakdown-section";
import { MonthlyTrendsSection } from "@/components/finance-summary/monthly-trends-section";
import { SummaryKpiCards } from "@/components/finance-summary/summary-kpi-cards";
import { currentIstMonth, shiftMonth } from "@/components/finance-summary/summary-kpis";
import { PageHeader } from "@/components/page-header";
import { RefreshButton } from "@/components/refresh-button";
import { Badge } from "@/components/ui/badge";
import { formatDateTime } from "@/lib/format";
import { getDb } from "@/server/db";
import { requirePageSession, resolveActiveSellerAccount } from "@/server/session";

export const metadata: Metadata = {
  title: "Monthly Financial Summary · Amazon India Seller Dashboard",
};

const MONTH_PARAM = /^\d{4}-\d{2}$/;
// Month labels come from a calendar date, so UTC keeps the day from shifting.
const monthLabel = new Intl.DateTimeFormat("en-IN", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const shortDayLabel = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const labelOf = (periodStart: string) => monthLabel.format(new Date(`${periodStart}T00:00:00Z`));
const formatShortDate = (isoDate: string) => shortDayLabel.format(new Date(`${isoDate}T00:00:00Z`));

export default async function FinanceSummaryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const session = await requirePageSession();
  const db = getDb();
  const { activeAccount } = await resolveActiveSellerAccount(db, session);
  const months = activeAccount ? await listFinancialSummaryMonths(db, activeAccount.id) : [];
  const currentMonthYm = currentIstMonth();
  const requested = (await searchParams).month;
  const month =
    typeof requested === "string" && MONTH_PARAM.test(requested)
      ? `${requested}-01`
      : (months[0] ?? `${currentMonthYm}-01`);
  const selectedMonthYm = month.slice(0, 7);
  const previousMonthYm = shiftMonth(selectedMonthYm, -1);
  const previousMonthStart = `${previousMonthYm}-01`;

  const summaries = activeAccount
    ? await getFinancialSummaryMonth(db, activeAccount.id, month)
    : [];
  const balances = activeAccount ? await getLatestFinancialBalances(db, activeAccount.id) : [];

  const trendMonthKeys = months.slice(0, 12);
  const monthlyData = activeAccount
    ? await Promise.all(
        trendMonthKeys.map(async (periodStart) => ({
          periodStart,
          summaries:
            periodStart === month
              ? summaries
              : await getFinancialSummaryMonth(db, activeAccount.id, periodStart),
        })),
      )
    : [];

  const previousSummaries =
    monthlyData.find((m) => m.periodStart === previousMonthStart)?.summaries ??
    (activeAccount && months.includes(previousMonthStart)
      ? await getFinancialSummaryMonth(db, activeAccount.id, previousMonthStart)
      : []);
  const fetchedAt = summaries.reduce<Date | null>(
    (latest, s) => (latest && latest > s.fetchedAt ? latest : s.fetchedAt),
    null,
  );
  const periodRange =
    summaries[0]?.periodStart && summaries[0]?.periodEnd
      ? `${formatShortDate(summaries[0].periodStart)} – ${formatShortDate(summaries[0].periodEnd)}`
      : "Period not synced yet";

  return (
    <>
      <PageHeader
        title="Monthly Financial Summary"
        description={
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-caption text-muted-foreground">
            <span className="font-medium text-foreground">{labelOf(month)}</span>
            <span aria-hidden="true">·</span>
            <span>Range: {periodRange}</span>
            <span aria-hidden="true">·</span>
            <span>
              Last synchronized:{" "}
              {fetchedAt ? formatDateTime(fetchedAt.toISOString()) : "Not synced yet"}
            </span>
            <Badge variant="neutral" className="font-normal">
              Amazon SP-API · Finances v2024-06-19
            </Badge>
          </div>
        }
        actions={<RefreshButton />}
      />

      <MonthSelector
        selectedMonth={selectedMonthYm}
        currentMonth={currentMonthYm}
        syncedMonths={months}
      />

      <p
        role="note"
        className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-caption text-muted-foreground"
      >
        <Info aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
        <span>
          These are Amazon-reported account-level figures. They are not reconciled with order-level
          financial data and are not used for seller profit calculations.
        </span>
      </p>

      <SummaryKpiCards summaries={summaries} />

      <BalancesSection balances={balances} />

      <MonthlyBreakdownSection
        monthLabel={labelOf(month)}
        summaries={summaries}
        fetchedAt={fetchedAt}
      />

      <MonthlyTrendsSection
        selectedMonthLabel={labelOf(month)}
        selectedMonthYm={selectedMonthYm}
        previousMonthYm={previousMonthYm}
        selectedSummaries={summaries}
        previousSummaries={previousSummaries}
        monthlyData={monthlyData}
      />
    </>
  );
}
