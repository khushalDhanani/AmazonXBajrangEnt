import { getSettlementDetail, type SettlementStatus } from "@amazonxbaj/db";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { FinanceSectionNav } from "@/components/finance/finance-nav";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
  title: "Settlement Detail · Finance · Amazon India Seller Dashboard",
};

function statusBadgeVariant(
  status: SettlementStatus,
): "success" | "warning" | "danger" | "neutral" {
  if (status === "Disbursed" || status === "Released") return "success";
  if (status === "Pending" || status === "Processing" || status === "Deferred") return "warning";
  if (status === "Failed") return "danger";
  return "neutral";
}

export default async function SettlementDetailPage({
  params,
}: {
  params: Promise<{ settlementId: string }>;
}) {
  await connection();
  const { settlementId } = await params;
  const decodedId = decodeURIComponent(settlementId);

  const session = await requirePageSession();
  const db = getDb();
  const { activeAccount } = await resolveActiveSellerAccount(db, session);
  if (!activeAccount) {
    notFound();
  }

  const detail = await getSettlementDetail(db, activeAccount.id, decodedId);
  if (!detail) {
    notFound();
  }

  const { summary, credits, deductions, transactions } = detail;

  return (
    <>
      <PageHeader
        title={`Settlement ${summary.settlementId}`}
        description={`${summary.identifierType === "SETTLEMENT_ID" ? "Settlement ID" : "Financial Event Group"} · ${formatDateTime(summary.periodStart.toISOString())} – ${formatDateTime(summary.periodEnd.toISOString())}`}
        actions={
          <div className="flex items-center gap-2">
            <Badge variant={statusBadgeVariant(summary.status)}>{summary.status}</Badge>
            <Link
              href="/finance/settlements"
              className="inline-flex h-8 items-center rounded-lg border bg-card px-3 text-body font-medium text-foreground hover:bg-muted/60"
            >
              Back to Settlements
            </Link>
          </div>
        }
      />

      <FinanceSectionNav active="settlements" />

      <section aria-label="Settlement totals" className="grid gap-3 sm:grid-cols-3">
        <StatCard
          label="Total credits"
          value={formatStoredAmount(summary.totalCreditsMinor, summary.currency)}
          description="Positive breakdown items across linked transactions"
        />
        <StatCard
          label="Total deductions"
          value={formatStoredAmount(summary.totalDeductionsMinor, summary.currency)}
          description="Fees, refunds, taxes, and negative adjustments"
        />
        <StatCard
          label="Net settlement"
          value={formatStoredAmount(summary.netSettlementMinor, summary.currency)}
          description={`Reconciles across ${summary.transactionCount} transaction(s)`}
        />
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Credits</CardTitle>
            <CardDescription>Sales, shipping, promotions, and reimbursements</CardDescription>
          </CardHeader>
          <CardContent>
            {credits.length === 0 ? (
              <p className="text-body text-muted-foreground">No credit entries in this group.</p>
            ) : (
              <dl className="divide-y">
                {credits.map((item) => (
                  <div key={item.label} className="flex items-baseline justify-between gap-4 py-2">
                    <dt className="text-body text-muted-foreground">{item.label}</dt>
                    <dd className="font-mono text-body font-medium tabular-nums text-foreground">
                      {formatStoredAmount(item.amountMinor, summary.currency)}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Deductions</CardTitle>
            <CardDescription>Amazon fees, refunds, taxes, and adjustments</CardDescription>
          </CardHeader>
          <CardContent>
            {deductions.length === 0 ? (
              <p className="text-body text-muted-foreground">No deduction entries in this group.</p>
            ) : (
              <dl className="divide-y">
                {deductions.map((item) => (
                  <div key={item.label} className="flex items-baseline justify-between gap-4 py-2">
                    <dt className="text-body text-muted-foreground">{item.label}</dt>
                    <dd className="font-mono text-body font-medium tabular-nums text-foreground">
                      {formatStoredAmount(item.amountMinor, summary.currency)}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Underlying transactions</CardTitle>
          <CardDescription>
            Original Amazon Finances API transactions contributing to this settlement total
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Transaction ID</TableHead>
                  <TableHead>Order reference</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Posted</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {transactions.map((tx) => (
                  <TableRow key={tx.id}>
                    <TableCell className="font-mono text-caption">{tx.transactionId}</TableCell>
                    <TableCell className="font-mono text-caption">
                      {tx.amazonOrderId ? (
                        <Link
                          href={`/orders/${encodeURIComponent(tx.amazonOrderId)}`}
                          className="text-primary underline-offset-4 hover:underline"
                        >
                          {tx.amazonOrderId}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-body">{tx.transactionType}</TableCell>
                    <TableCell className="text-caption text-muted-foreground">
                      {tx.transactionStatus ?? "Unknown"}
                    </TableCell>
                    <TableCell className="text-caption text-muted-foreground">
                      {formatDateTime(tx.postedDate.toISOString())}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {formatStoredAmount(tx.totalAmountMinor, tx.currency)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </>
  );
}
