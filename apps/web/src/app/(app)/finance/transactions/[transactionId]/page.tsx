import { getFinancialTransactionDetail } from "@amazonxbaj/db";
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
  title: "Transaction Detail · Finance · Amazon India Seller Dashboard",
};

function statusBadgeVariant(status: string | null): "success" | "warning" | "neutral" {
  const upper = (status ?? "").trim().toUpperCase();
  if (upper === "RELEASED") return "success";
  if (upper === "DEFERRED" || upper === "DEFERRED_RELEASED") return "warning";
  return "neutral";
}

export default async function TransactionDetailPage({
  params,
}: {
  params: Promise<{ transactionId: string }>;
}) {
  await connection();
  const { transactionId } = await params;
  const decodedId = decodeURIComponent(transactionId);

  const session = await requirePageSession();
  const db = getDb();
  const { activeAccount } = await resolveActiveSellerAccount(db, session);
  if (!activeAccount) {
    notFound();
  }

  const detail = await getFinancialTransactionDetail(db, activeAccount.id, decodedId);
  if (!detail) {
    notFound();
  }

  const { transaction, breakdowns } = detail;

  return (
    <>
      <PageHeader
        title={`Transaction ${transaction.transactionId}`}
        description={`${transaction.transactionType} · Posted ${formatDateTime(transaction.postedDate.toISOString())}`}
        actions={
          <div className="flex items-center gap-2">
            <Badge variant={statusBadgeVariant(transaction.transactionStatus)}>
              {transaction.transactionStatus ?? "Unknown"}
            </Badge>
            <Link
              href="/finance/transactions"
              className="inline-flex h-8 items-center rounded-lg border bg-card px-3 text-body font-medium text-foreground hover:bg-muted/60"
            >
              Back to Transactions
            </Link>
          </div>
        }
      />

      <FinanceSectionNav active="transactions" />

      <section aria-label="Transaction summary" className="grid gap-3 sm:grid-cols-3">
        <StatCard
          label="Transaction total"
          value={formatStoredAmount(transaction.totalAmountMinor, transaction.currency)}
          description={transaction.description ?? "Amazon Finances API transaction total"}
        />
        <StatCard
          label="Order reference"
          value={
            transaction.amazonOrderId ? (
              <Link
                href={`/orders/${encodeURIComponent(transaction.amazonOrderId)}`}
                className="font-mono text-body text-primary underline-offset-4 hover:underline"
              >
                {transaction.amazonOrderId}
              </Link>
            ) : undefined
          }
          missingLabel="Not linked"
          description="Amazon order ID from relatedIdentifiers"
        />
        <StatCard
          label="Settlement reference"
          value={
            transaction.settlementId ? (
              <Link
                href={`/finance/settlements/${encodeURIComponent(transaction.settlementId)}`}
                className="font-mono text-body text-primary underline-offset-4 hover:underline"
              >
                {transaction.settlementId}
              </Link>
            ) : undefined
          }
          missingLabel="Not available"
          description={
            transaction.settlementIdentifierType ?? "No settlement identifier on transaction"
          }
        />
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Breakdown lines</CardTitle>
          <CardDescription>
            Transaction-level and item-level breakdown lines stored from Amazon Finances API
          </CardDescription>
        </CardHeader>
        <CardContent>
          {breakdowns.length === 0 ? (
            <p className="text-body text-muted-foreground">
              No breakdown lines recorded for this transaction.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Path</TableHead>
                    <TableHead>Breakdown type</TableHead>
                    <TableHead>SKU</TableHead>
                    <TableHead>ASIN</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {breakdowns.map((line) => (
                    <TableRow key={line.id}>
                      <TableCell className="font-mono text-caption text-muted-foreground">
                        {line.path}
                      </TableCell>
                      <TableCell className="font-mono text-caption font-medium">
                        {line.breakdownType}
                      </TableCell>
                      <TableCell className="font-mono text-caption">
                        {line.sku ?? <span className="text-muted-foreground">—</span>}
                      </TableCell>
                      <TableCell className="font-mono text-caption">
                        {line.asin ?? <span className="text-muted-foreground">—</span>}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {formatStoredAmount(line.amountMinor, line.currency)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </>
  );
}
