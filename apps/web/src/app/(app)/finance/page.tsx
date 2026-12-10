import { listFinanceOrders, listFinancesSyncStatus } from "@amazonxbaj/db";
import { IST_OFFSET_MS } from "@amazonxbaj/shared";
import {
  AlertCircle,
  ArrowDownUp,
  BadgeIndianRupee,
  Clock,
  Hourglass,
  ReceiptIndianRupee,
  RotateCcw,
  Wallet,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { RefreshButton } from "@/components/refresh-button";
import { StatCard } from "@/components/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  financeHref,
  hasActiveFinanceFilters,
  parseFinancePageState,
  toFinanceOrdersQuery,
  type FinancePageState,
} from "@/lib/finance-query";
import { formatDateTime, formatStoredAmount } from "@/lib/format";
import { getDb } from "@/server/db";
import { requirePageSession, resolveActiveSellerAccount } from "@/server/session";

export const metadata: Metadata = { title: "Finance · Amazon India Seller Dashboard" };

const DAY_MS = 24 * 60 * 60 * 1000;

function istDateString(utcMs: number): string {
  return new Date(utcMs + IST_OFFSET_MS).toISOString().slice(0, 10);
}

const FINANCE_SECTIONS = [
  { label: "Overview", href: "/finance", active: true },
  { label: "Settlements", active: false },
  { label: "Transactions", active: false },
  { label: "Fee Analysis", active: false },
  { label: "Reconciliation", active: false },
] as const;

function FinanceSectionNav() {
  return (
    <nav
      aria-label="Finance sections"
      className="flex flex-wrap items-center gap-1.5 border-b pb-2.5"
    >
      {FINANCE_SECTIONS.map((item) =>
        "href" in item ? (
          <Link
            key={item.label}
            href={item.href}
            aria-current="page"
            className="inline-flex h-8 items-center rounded-lg bg-primary px-3 text-body font-medium text-primary-foreground"
          >
            {item.label}
          </Link>
        ) : (
          <span
            key={item.label}
            aria-disabled="true"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-body font-medium text-muted-foreground opacity-70"
          >
            <span>{item.label}</span>
            <Badge variant="neutral" className="px-1.5 py-0 text-[10px]">
              Soon
            </Badge>
          </span>
        ),
      )}
    </nav>
  );
}

function FinancePeriodSelector({ state, nowMs }: { state: FinancePageState; nowMs: number }) {
  const todayIst = istDateString(nowMs);
  const last7Ist = istDateString(nowMs - 6 * DAY_MS);
  const last30Ist = istDateString(nowMs - 29 * DAY_MS);
  const monthStartIst = `${todayIst.slice(0, 7)}-01`;

  const presets = [
    { label: "Last 7 days", from: last7Ist, to: todayIst },
    { label: "Last 30 days", from: last30Ist, to: todayIst },
    { label: "This month", from: monthStartIst, to: todayIst },
  ];

  return (
    <form
      method="get"
      action="/finance"
      role="search"
      aria-label="Financial period"
      className="flex flex-wrap items-end justify-between gap-2.5 rounded-xl border bg-card p-3 shadow-xs"
    >
      <div className="flex flex-wrap items-end gap-2.5">
        <div className="grid gap-1">
          <label htmlFor="finance-from" className="text-caption font-medium">
            Period from
          </label>
          <Input
            id="finance-from"
            name="from"
            type="date"
            defaultValue={state.from ?? ""}
            className="h-touch md:h-8"
          />
        </div>
        <div className="grid gap-1">
          <label htmlFor="finance-to" className="text-caption font-medium">
            Period to
          </label>
          <Input
            id="finance-to"
            name="to"
            type="date"
            defaultValue={state.to ?? ""}
            className="h-touch md:h-8"
          />
        </div>
        <div className="flex gap-2">
          <Button type="submit" className="h-touch md:h-8">
            Apply
          </Button>
          {hasActiveFinanceFilters(state) ? (
            <Button asChild variant="ghost" className="h-touch md:h-8">
              <Link
                href={financeHref(state, {
                  from: null,
                  to: null,
                  status: "all",
                  q: null,
                  page: 1,
                })}
              >
                Clear
              </Link>
            </Button>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1 text-caption">
        <span className="mr-1 text-muted-foreground">Presets:</span>
        {presets.map((preset) => {
          const active = state.from === preset.from && state.to === preset.to;
          return (
            <Button
              key={preset.label}
              asChild
              variant={active ? "secondary" : "ghost"}
              size="sm"
              className="h-7 px-2 text-caption"
            >
              <Link href={financeHref(state, { from: preset.from, to: preset.to, page: 1 })}>
                {preset.label}
              </Link>
            </Button>
          );
        })}
      </div>
    </form>
  );
}

function BreakdownRow({
  label,
  value,
  note,
}: {
  label: string;
  value: string | undefined;
  note?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className="min-w-0 text-body text-muted-foreground">
        <span>{label}</span>
        {note ? <span className="block text-caption">{note}</span> : null}
      </dt>
      <dd className="shrink-0 font-mono text-body font-medium tabular-nums text-foreground">
        {value ?? (
          <span className="font-sans font-normal text-muted-foreground">Not available</span>
        )}
      </dd>
    </div>
  );
}

export default async function FinancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const nowMs = new Date().getTime();
  const session = await requirePageSession();
  const state = parseFinancePageState(await searchParams);
  const db = getDb();
  const { activeAccount } = await resolveActiveSellerAccount(db, session);

  const [financeData, syncStatus] = activeAccount
    ? await Promise.all([
        listFinanceOrders(db, {
          ...toFinanceOrdersQuery({ ...state, page: 1, size: 10 }),
          sellerAccountId: activeAccount.id,
        }),
        listFinancesSyncStatus(db, activeAccount.id),
      ])
    : [
        {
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
        },
        [],
      ];

  const { aggregates } = financeData;
  const filtered = hasActiveFinanceFilters(state);

  const settledAmount = formatStoredAmount(aggregates.netSettlementMinor, aggregates.currency);
  const deferredAmount = formatStoredAmount(
    aggregates.deferredNetMinor,
    aggregates.deferredCurrency,
  );
  const feesAmount = formatStoredAmount(aggregates.amazonFeesMinor, aggregates.currency);
  const adjustmentsAmount = formatStoredAmount(aggregates.otherChargesMinor, aggregates.currency);

  const postedNote =
    aggregates.postedOrdersCount > 0
      ? `Posted Amazon transactions (${aggregates.postedOrdersCount} order(s))`
      : "No posted orders yet; Finances data can lag up to 48 hours";

  return (
    <>
      <PageHeader
        title="Finance"
        description={
          <ul className="space-y-0.5">
            {syncStatus.length === 0 ? (
              <li>No seller account yet. Run pnpm db:seed, then start the worker.</li>
            ) : (
              syncStatus.map((status) => (
                <li key={status.sellerAccountId}>
                  {status.sellerAccountName}: last successful finances sync{" "}
                  {status.lastSuccessAt
                    ? formatDateTime(status.lastSuccessAt.toISOString())
                    : "never"}
                  {status.lastError ? (
                    <span className="text-status-danger-fg">
                      {" "}
                      · most recent sync attempt failed (see worker logs)
                    </span>
                  ) : null}
                </li>
              ))
            )}
          </ul>
        }
        actions={
          <>
            {activeAccount ? (
              <Badge variant="neutral" className="h-touch gap-1.5 px-3 text-body md:h-8">
                <Clock aria-hidden="true" className="size-3.5" />
                Pending finances: {aggregates.pendingOrdersCount}
              </Badge>
            ) : null}
            <RefreshButton />
          </>
        }
      />

      <FinanceSectionNav />

      <FinancePeriodSelector state={state} nowMs={nowMs} />

      <section
        aria-label="Finance metrics"
        className="grid gap-gutter sm:grid-cols-2 lg:grid-cols-3"
      >
        <StatCard
          label="Net proceeds"
          value={settledAmount}
          description={postedNote}
          icon={Wallet}
        />
        <StatCard
          label="Settled amount"
          value={settledAmount}
          description={
            aggregates.postedOrdersCount > 0
              ? `Released to settlement (${aggregates.postedOrdersCount} order(s))`
              : "No released settlements yet"
          }
          icon={BadgeIndianRupee}
        />
        <StatCard
          label="Deferred amount"
          value={deferredAmount}
          description={
            aggregates.deferredOrdersCount > 0
              ? `Amazon, not yet released, ${aggregates.deferredOrdersCount} order(s)`
              : "No deferred funds"
          }
          icon={Hourglass}
        />
        <StatCard
          label="Amazon fees"
          value={feesAmount}
          description={
            aggregates.postedOrdersCount > 0
              ? `Posted fee deductions (${aggregates.postedOrdersCount} order(s))`
              : "No posted orders yet"
          }
          icon={ReceiptIndianRupee}
        />
        <StatCard
          label="Refunds and adjustments"
          value={adjustmentsAmount}
          description={
            aggregates.otherChargesMinor !== null
              ? "Other / unclassified posted adjustments; separate refunds total not broken out"
              : "No posted adjustments; separate refunds total not broken out"
          }
          icon={RotateCcw}
        />
        <StatCard
          label="Reimbursements"
          value={undefined}
          missingLabel="Not available"
          description="Reimbursements breakdown not yet separated in Finances sync"
          icon={ArrowDownUp}
        />
      </section>

      {aggregates.totalMatchingOrders === 0 ? (
        <EmptyState
          title={
            filtered ? "No financial data matches this period" : "No financial data synced yet"
          }
          description={
            filtered
              ? "Try widening or clearing the selected financial period."
              : "Amazon Finances API summaries appear here after the worker syncs."
          }
        />
      ) : (
        <section aria-label="Financial breakdown" className="grid gap-gutter lg:grid-cols-3">
          <Card size="sm">
            <CardHeader>
              <CardTitle className="text-lead">Sales &amp; Promotions</CardTitle>
              <CardDescription>Posted customer charges and promotional rebates</CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="divide-y divide-border/60">
                <BreakdownRow
                  label="Sales (Product charges)"
                  value={formatStoredAmount(aggregates.productChargesMinor, aggregates.currency)}
                />
                <BreakdownRow
                  label="Promotions &amp; rebates"
                  value={formatStoredAmount(aggregates.promoRebatesMinor, aggregates.currency)}
                />
              </dl>
            </CardContent>
          </Card>

          <Card size="sm">
            <CardHeader>
              <CardTitle className="text-lead">Amazon Fees &amp; Taxes</CardTitle>
              <CardDescription>Posted marketplace fees and statutory tax lines</CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="divide-y divide-border/60">
                <BreakdownRow
                  label="Amazon fees"
                  value={formatStoredAmount(aggregates.amazonFeesMinor, aggregates.currency)}
                />
                <BreakdownRow
                  label="Taxes (Product tax)"
                  value={formatStoredAmount(aggregates.taxMinor, aggregates.currency)}
                />
                <BreakdownRow
                  label="TCS deducted"
                  value={formatStoredAmount(aggregates.tcsMinor, aggregates.currency)}
                />
              </dl>
            </CardContent>
          </Card>

          <Card size="sm">
            <CardHeader>
              <CardTitle className="text-lead">Refunds, Adjustments &amp; Reimbursements</CardTitle>
              <CardDescription>Posted adjustments and non-standard line items</CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="divide-y divide-border/60">
                <BreakdownRow
                  label="Other / unclassified adjustments"
                  value={formatStoredAmount(aggregates.otherChargesMinor, aggregates.currency)}
                />
                <BreakdownRow
                  label="Refunds (separate total)"
                  value={undefined}
                  note="Included in order net; separate total not broken out"
                />
                <BreakdownRow
                  label="Reimbursements"
                  value={undefined}
                  note="Not yet separated in Finances sync"
                />
              </dl>
            </CardContent>
          </Card>
        </section>
      )}

      {aggregates.unclassifiedTotals.length > 0 ? (
        <Card size="sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lead">
              <AlertCircle aria-hidden="true" className="size-4 text-status-warning-fg" />
              Unclassified breakdown lines
            </CardTitle>
            <CardDescription>
              Amazon breakdown types not yet mapped to a category appear under &ldquo;Other /
              unclassified&rdquo; (posted and deferred).
            </CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {aggregates.unclassifiedTotals.map((item) => (
                <div
                  key={`${item.currency}-${item.breakdownType}`}
                  className="rounded-lg border bg-muted/40 px-3 py-2"
                >
                  <dt className="font-mono text-caption text-muted-foreground">
                    {item.breakdownType}
                  </dt>
                  <dd className="mt-0.5 text-body font-semibold tabular-nums">
                    {formatStoredAmount(item.amountMinor, item.currency)}
                  </dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
