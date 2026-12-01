import {
  getFinancialSummaryMonth,
  getLatestFinancialBalances,
  listFinancialSummaryMonths,
  type StoredFinancialBalance,
  type StoredFinancialSummary,
} from "@amazonxbaj/db";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { RefreshButton } from "@/components/refresh-button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { formatCode, formatDateTime, formatStoredAmount, NOT_AVAILABLE } from "@/lib/format";
import { getDb } from "@/server/db";
import { requirePageSession, resolveActiveSellerAccount } from "@/server/session";

export const metadata: Metadata = { title: "Monthly summary · Amazon India Seller Dashboard" };

const MONTH_PARAM = /^\d{4}-\d{2}$/;
// Month labels come from a calendar date, so UTC keeps the day from shifting.
const monthLabel = new Intl.DateTimeFormat("en-IN", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const labelOf = (periodStart: string) => monthLabel.format(new Date(`${periodStart}T00:00:00Z`));
const dayLabel = new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeZone: "UTC" });

/** Sum of one line across account types, or null when a part is missing or not INR. */
function total(cells: ({ amountMinor: bigint; currency: string } | undefined)[]): string {
  const present = cells.filter((cell) => cell !== undefined);
  if (present.length === 0 || present.some((cell) => cell.currency !== "INR")) {
    return NOT_AVAILABLE;
  }
  return formatStoredAmount(
    present.reduce((sum, cell) => sum + cell.amountMinor, 0n),
    "INR",
  );
}

function SummaryTable({ summaries }: { summaries: StoredFinancialSummary[] }) {
  const lines = new Map<string, { breakdownType: string; depth: number }>();
  for (const summary of summaries) {
    for (const line of summary.lines) lines.set(line.path, line);
  }
  // "/" sorts before letters and "_", so every line follows its group.
  const paths = [...lines.keys()].sort();
  const cell = (summary: StoredFinancialSummary, path: string) =>
    summary.lines.find((line) => line.path === path);

  return (
    <Table containerClassName="overflow-auto rounded-xl border bg-card shadow-xs">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead>Line</TableHead>
          {summaries.map((summary) => (
            <TableHead key={summary.accountType} className="text-right">
              <span title={summary.accountType}>{formatCode(summary.accountType)}</span>
            </TableHead>
          ))}
          <TableHead className="text-right">Total</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {paths.map((path) => {
          const line = lines.get(path);
          const cells = summaries.map((summary) => cell(summary, path));
          return (
            <TableRow key={path}>
              <TableCell className={cn(line?.depth === 0 ? "font-semibold" : "pl-8")}>
                {line ? (
                  <span title={line.breakdownType}>{formatCode(line.breakdownType)}</span>
                ) : null}
              </TableCell>
              {cells.map((amount, index) => (
                <TableCell key={summaries[index]?.accountType} className="text-right tabular-nums">
                  {amount ? formatStoredAmount(amount.amountMinor, amount.currency) : NOT_AVAILABLE}
                </TableCell>
              ))}
              <TableCell className="text-right tabular-nums">{total(cells)}</TableCell>
            </TableRow>
          );
        })}
        <TableRow className="font-semibold">
          <TableCell>Net proceeds</TableCell>
          {summaries.map((summary) => (
            <TableCell key={summary.accountType} className="text-right tabular-nums">
              {formatStoredAmount(summary.netProceedsMinor, summary.currency)}
            </TableCell>
          ))}
          <TableCell className="text-right tabular-nums">
            {total(
              summaries.map((s) => ({ amountMinor: s.netProceedsMinor, currency: s.currency })),
            )}
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>
  );
}

/** Latest balances: one row per balance (sub-balances indented), one column per account type. */
function BalancesTable({ balances }: { balances: StoredFinancialBalance[] }) {
  const accountTypes = [...new Set(balances.map((b) => b.accountType))];
  const rows = new Map<string, StoredFinancialBalance>();
  for (const balance of balances) rows.set(balance.path, balance);
  // "/" sorts before letters and "_", so every sub-balance follows its parent.
  const paths = [...rows.keys()].sort();

  return (
    <Table containerClassName="overflow-auto rounded-xl border bg-card shadow-xs">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead>Balance</TableHead>
          {accountTypes.map((accountType) => (
            <TableHead key={accountType} className="text-right">
              <span title={accountType}>{formatCode(accountType)}</span>
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {paths.map((path) => {
          const row = rows.get(path);
          return (
            <TableRow key={path}>
              <TableCell
                className={cn(
                  row?.depth === 0 && "font-semibold",
                  row?.depth === 1 && "pl-8",
                  (row?.depth ?? 0) >= 2 && "pl-14",
                )}
              >
                {row ? <span title={row.balanceType}>{formatCode(row.balanceType)}</span> : null}
              </TableCell>
              {accountTypes.map((accountType) => {
                const amount = balances.find(
                  (b) => b.accountType === accountType && b.path === path,
                );
                return (
                  <TableCell key={accountType} className="text-right tabular-nums">
                    {amount
                      ? formatStoredAmount(amount.amountMinor, amount.currency)
                      : NOT_AVAILABLE}
                  </TableCell>
                );
              })}
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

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
  const requested = (await searchParams).month;
  const month =
    typeof requested === "string" && MONTH_PARAM.test(requested)
      ? `${requested}-01`
      : (months[0] ?? null);
  const summaries =
    activeAccount && month ? await getFinancialSummaryMonth(db, activeAccount.id, month) : [];
  const balances = activeAccount ? await getLatestFinancialBalances(db, activeAccount.id) : [];
  const balancesFetchedAt = balances[0]?.fetchedAt ?? null;
  const fetchedAt = summaries.reduce<Date | null>(
    (latest, s) => (latest && latest > s.fetchedAt ? latest : s.fetchedAt),
    null,
  );

  return (
    <>
      <PageHeader
        title="Monthly summary"
        description="Figures as reported by Amazon for the whole account; not reconciled with order data and not used for profit."
        actions={<RefreshButton />}
      />
      <section aria-labelledby="balances" className="mb-6 space-y-2">
        <h2 id="balances" className="text-title font-semibold">
          Balances
        </h2>
        {balances.length === 0 ? (
          <EmptyState
            title="Balances not synced yet"
            description="The worker fetches Amazon's account balances once a day. They appear here after it runs."
          />
        ) : (
          <>
            <p className="text-body text-muted-foreground">
              As of {dayLabel.format(new Date(`${balances[0]?.snapshotDate}T00:00:00Z`))}. Last
              updated{" "}
              {balancesFetchedAt ? formatDateTime(balancesFetchedAt.toISOString()) : NOT_AVAILABLE}.
            </p>
            <BalancesTable balances={balances} />
          </>
        )}
      </section>
      {months.length > 0 ? (
        <nav aria-label="Months" className="mb-4 flex flex-wrap gap-2">
          {months.map((m) => (
            <Link
              key={m}
              href={`/finance-summary?month=${m.slice(0, 7)}`}
              aria-current={m === month ? "page" : undefined}
              className={cn(
                "rounded-md border px-3 py-1 text-body",
                m === month ? "bg-primary text-primary-foreground" : "hover:bg-muted",
              )}
            >
              {labelOf(m)}
            </Link>
          ))}
        </nav>
      ) : null}
      {summaries.length === 0 || !month ? (
        <EmptyState
          title="Not synced yet"
          description="The worker fetches Amazon's monthly summary once a day. Months appear here after it runs."
        />
      ) : (
        <section aria-labelledby="summary-month" className="space-y-2">
          <h2 id="summary-month" className="text-title font-semibold">
            {labelOf(month)}
          </h2>
          <p className="text-body text-muted-foreground">
            Up to {summaries[0]?.periodEnd}. Last updated{" "}
            {fetchedAt ? formatDateTime(fetchedAt.toISOString()) : NOT_AVAILABLE}.
          </p>
          <SummaryTable summaries={summaries} />
        </section>
      )}
    </>
  );
}
