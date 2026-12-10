import { getFeeAnalysis, listFinancesSyncStatus } from "@amazonxbaj/db";
import { Layers, Percent, ReceiptIndianRupee, ShieldAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { EmptyState } from "@/components/empty-state";
import { FinanceSectionNav } from "@/components/finance/finance-nav";
import { PageHeader } from "@/components/page-header";
import { RefreshButton } from "@/components/refresh-button";
import { StatCard } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDateTime, formatStoredAmount } from "@/lib/format";
import { getDb } from "@/server/db";
import { requirePageSession, resolveActiveSellerAccount } from "@/server/session";

export const metadata: Metadata = {
  title: "Fee Analysis · Finance · Amazon India Seller Dashboard",
};

function firstParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function parseDateParam(value: string): string | undefined {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;
}

export default async function FinanceFeeAnalysisPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const sp = await searchParams;
  const from = parseDateParam(firstParam(sp.from).trim());
  const to = parseDateParam(firstParam(sp.to).trim());
  const sku = firstParam(sp.sku).trim();

  const session = await requirePageSession();
  const db = getDb();
  const { activeAccount } = await resolveActiveSellerAccount(db, session);

  const [analysis, syncStatus] = activeAccount
    ? await Promise.all([
        getFeeAnalysis(db, {
          sellerAccountId: activeAccount.id,
          from,
          to,
          sku: sku || undefined,
        }),
        listFinancesSyncStatus(db, activeAccount.id),
      ])
    : [
        {
          currency: null,
          totalFeesMinor: null,
          baseFeesMinor: null,
          feeGstMinor: null,
          transactionCount: 0,
          byFeeType: [],
          bySku: [],
        },
        [],
      ];

  const lastSync = syncStatus
    .map((s) => s.lastSuccessAt)
    .filter((d): d is Date => d !== null)
    .sort((a, b) => b.getTime() - a.getTime())[0];

  const hasFilters = Boolean(from || to || sku);

  return (
    <>
      <PageHeader
        title="Finance"
        description={
          lastSync
            ? `Amazon fee breakdown by fee type and SKU · Last synced ${formatDateTime(lastSync.toISOString())}`
            : "Amazon fee breakdown by fee type and SKU · No finances sync yet"
        }
        actions={<RefreshButton />}
      />

      <FinanceSectionNav active="fee-analysis" />

      <form
        method="get"
        action="/finance/fee-analysis"
        role="search"
        aria-label="Fee analysis filters"
        className="flex flex-wrap items-end justify-between gap-2.5 rounded-xl border bg-card p-3 shadow-xs"
      >
        <div className="flex flex-wrap items-end gap-2.5">
          <div className="grid gap-1">
            <label htmlFor="fee-sku" className="text-caption font-medium">
              SKU
            </label>
            <Input
              id="fee-sku"
              name="sku"
              type="search"
              placeholder="Filter by SKU…"
              defaultValue={sku}
              className="w-48"
            />
          </div>
          <div className="grid gap-1">
            <label htmlFor="fee-from" className="text-caption font-medium">
              Posted from
            </label>
            <Input
              id="fee-from"
              name="from"
              type="date"
              defaultValue={from ?? ""}
              className="w-40"
            />
          </div>
          <div className="grid gap-1">
            <label htmlFor="fee-to" className="text-caption font-medium">
              Posted to
            </label>
            <Input id="fee-to" name="to" type="date" defaultValue={to ?? ""} className="w-40" />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button type="submit" size="sm">
            Apply
          </Button>
          {hasFilters ? (
            <Link
              href="/finance/fee-analysis"
              className="inline-flex h-8 items-center rounded-lg border bg-card px-2.5 text-caption font-medium text-muted-foreground hover:text-foreground"
            >
              Clear
            </Link>
          ) : null}
        </div>
      </form>

      <section aria-label="Fee summary" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Total Amazon fees"
          value={
            analysis.totalFeesMinor !== null
              ? formatStoredAmount(analysis.totalFeesMinor, analysis.currency)
              : undefined
          }
          missingLabel="Not available"
          description="All AmazonFees lines across matching transactions"
          icon={ReceiptIndianRupee}
        />
        <StatCard
          label="Base marketplace fees"
          value={
            analysis.baseFeesMinor !== null
              ? formatStoredAmount(analysis.baseFeesMinor, analysis.currency)
              : undefined
          }
          missingLabel="Not available"
          description="Referral, closing, and fulfilment fees before fee GST"
          icon={Layers}
        />
        <StatCard
          label="GST on Amazon fees"
          value={
            analysis.feeGstMinor !== null
              ? formatStoredAmount(analysis.feeGstMinor, analysis.currency)
              : undefined
          }
          missingLabel="Not available"
          description="Tax lines nested under AmazonFees"
          icon={Percent}
        />
        <StatCard
          label="Transactions with fees"
          value={String(analysis.transactionCount)}
          description="Distinct synced transactions containing AmazonFees"
          icon={ShieldAlert}
        />
      </section>

      {analysis.transactionCount === 0 ? (
        <EmptyState
          title={hasFilters ? "No fee lines match these filters" : "No fee lines synced yet"}
          description={
            hasFilters
              ? "Try clearing the SKU or date range filters."
              : "AmazonFees breakdown lines will appear here after finances sync."
          }
          action={
            hasFilters ? (
              <Link
                href="/finance/fee-analysis"
                className="mt-2 inline-flex h-8 items-center rounded-lg border bg-card px-3 text-body font-medium text-foreground hover:bg-muted/60"
              >
                Clear filters
              </Link>
            ) : undefined
          }
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Fee breakdown by type</CardTitle>
              <CardDescription>
                Amazon fee categories extracted from `items/` AmazonFees breakdown lines
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Fee type</TableHead>
                      <TableHead className="text-right">Lines</TableHead>
                      <TableHead className="text-right">Share</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {analysis.byFeeType.map((row) => (
                      <TableRow key={row.feeType}>
                        <TableCell className="font-mono text-caption font-medium">
                          {row.feeType}
                        </TableCell>
                        <TableCell className="text-right font-mono tabular-nums">
                          {row.lineCount}
                        </TableCell>
                        <TableCell className="text-right font-mono tabular-nums text-muted-foreground">
                          {row.sharePercent}
                        </TableCell>
                        <TableCell className="text-right font-mono font-semibold tabular-nums">
                          {formatStoredAmount(row.amountMinor, analysis.currency)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Fees by SKU</CardTitle>
              <CardDescription>
                AmazonFees aggregated per SKU (never double-counting `breakdowns/` copies)
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>SKU</TableHead>
                      <TableHead className="text-right">Txs</TableHead>
                      <TableHead className="text-right">Base fees</TableHead>
                      <TableHead className="text-right">Fee GST</TableHead>
                      <TableHead className="text-right">Total fees</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {analysis.bySku.map((row) => (
                      <TableRow key={row.sku ?? "__UNASSIGNED__"}>
                        <TableCell>
                          <div className="font-mono text-caption font-medium">
                            {row.sku ?? <span className="text-muted-foreground">Unassigned</span>}
                          </div>
                          {row.asin ? (
                            <div className="font-mono text-caption text-muted-foreground">
                              {row.asin}
                            </div>
                          ) : null}
                        </TableCell>
                        <TableCell className="text-right font-mono tabular-nums">
                          {row.transactionCount}
                        </TableCell>
                        <TableCell className="text-right font-mono tabular-nums">
                          {formatStoredAmount(row.baseFeesMinor, analysis.currency)}
                        </TableCell>
                        <TableCell className="text-right font-mono tabular-nums">
                          {formatStoredAmount(row.feeGstMinor, analysis.currency)}
                        </TableCell>
                        <TableCell className="text-right font-mono font-semibold tabular-nums">
                          {formatStoredAmount(row.totalFeesMinor, analysis.currency)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </>
  );
}
