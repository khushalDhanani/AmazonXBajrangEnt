import { getDashboardSummary, type DashboardSummary } from "@amazonxbaj/db";
import { AlarmClock, IndianRupee, PackageOpen, Truck } from "lucide-react";
import Link from "next/link";
import { connection } from "next/server";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { RefreshButton } from "@/components/refresh-button";
import { StatCard } from "@/components/stat-card";
import { StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDateTime, formatRelativeDeadline, formatText } from "@/lib/format";
import { getServerNow } from "@/server/clock";
import { getDb } from "@/server/db";
import type { SessionPayload } from "@/server/auth";
import { requirePageSession, resolveActiveSellerAccount } from "@/server/session";

async function safeDashboardSummary(
  now: Date,
  session: SessionPayload,
): Promise<DashboardSummary | null> {
  try {
    const db = getDb();
    const { activeAccount } = await resolveActiveSellerAccount(db, session);
    if (!activeAccount) {
      return {
        toShipCount: 0,
        lateRiskCount: 0,
        inTransitCount: 0,
        feesPendingCount: 0,
        toShipOrders: [],
      };
    }
    return await getDashboardSummary(db, now, 10, activeAccount.id);
  } catch {
    return null;
  }
}

export default async function DashboardPage() {
  await connection();
  const session = await requirePageSession();
  const now = getServerNow();
  const summary = await safeDashboardSummary(now, session);

  return (
    <>
      <PageHeader
        title="Dashboard"
        description="Your daily overview of orders, shipping and fees."
        actions={<RefreshButton />}
      />

      <section aria-label="Key metrics" className="grid gap-gutter sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="To ship"
          value={summary === null ? undefined : String(summary.toShipCount)}
          description={
            summary === null ? "Database unavailable" : "Unshipped and partially shipped orders"
          }
          icon={PackageOpen}
        />
        <StatCard
          label="Late risk"
          value={summary === null ? undefined : String(summary.lateRiskCount)}
          description={
            summary === null
              ? "Database unavailable"
              : "Ship-by deadline overdue or within 24 hours"
          }
          icon={AlarmClock}
        />
        <StatCard
          label="In transit"
          value={summary === null ? undefined : String(summary.inTransitCount)}
          description={
            summary === null
              ? "Database unavailable"
              : "Non-returned orders with packages in transit"
          }
          icon={Truck}
        />
        <StatCard
          label="Fees pending"
          value={summary === null ? undefined : String(summary.feesPendingCount)}
          description={
            summary === null ? "Database unavailable" : "Non-cancelled orders awaiting transactions"
          }
          icon={IndianRupee}
        />
      </section>

      {summary === null ? (
        <EmptyState
          title="Database unavailable"
          description="Could not load shipping and finance metrics. Check that the database is running."
          action={
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline" className="h-touch md:h-8">
                <Link href="/orders">View orders</Link>
              </Button>
              <Button asChild variant="outline" className="h-touch md:h-8">
                <Link href="/finance">View finance</Link>
              </Button>
            </div>
          }
        />
      ) : summary.toShipOrders.length === 0 ? (
        <EmptyState
          title="No unshipped orders"
          description="All synced orders are shipped or cancelled, or no orders have been synced yet."
          action={
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline" className="h-touch md:h-8">
                <Link href="/orders">View orders</Link>
              </Button>
              <Button asChild variant="outline" className="h-touch md:h-8">
                <Link href="/finance">View finance</Link>
              </Button>
            </div>
          }
        />
      ) : (
        <section aria-label="Orders to ship soon" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lead font-semibold">Orders to ship soon</h2>
              <p className="text-caption text-muted-foreground">
                Ordered by earliest ship-by deadline ({summary.toShipCount} total to ship)
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline" className="h-touch md:h-8">
                <Link href="/orders?status=UNSHIPPED">View unshipped</Link>
              </Button>
              <Button asChild variant="outline" className="h-touch md:h-8">
                <Link href="/finance">View finance</Link>
              </Button>
            </div>
          </div>

          <Table containerClassName="overflow-auto rounded-xl border bg-card shadow-xs">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Order ID</TableHead>
                <TableHead>Purchase date</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Channel</TableHead>
                <TableHead className="text-right">Items</TableHead>
                <TableHead>Ship by (latest)</TableHead>
                <TableHead>Deadline</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {summary.toShipOrders.map((order) => {
                const deadline = order.shipByLatest
                  ? formatRelativeDeadline(order.shipByLatest.toISOString(), now)
                  : null;
                return (
                  <TableRow key={order.id}>
                    <TableCell className="font-mono text-caption font-semibold">
                      <Link
                        href={`/orders/${order.id}`}
                        className="rounded-sm text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        {order.amazonOrderId}
                      </Link>
                    </TableCell>
                    <TableCell>{formatDateTime(order.createdTime.toISOString())}</TableCell>
                    <TableCell>
                      {order.fulfillmentStatus ? (
                        <StatusBadge kind="order" status={order.fulfillmentStatus} />
                      ) : (
                        formatText(null)
                      )}
                    </TableCell>
                    <TableCell>{formatText(order.fulfilledBy)}</TableCell>
                    <TableCell className="text-right">{formatText(order.unitsOrdered)}</TableCell>
                    <TableCell>
                      {order.shipByLatest
                        ? formatDateTime(order.shipByLatest.toISOString())
                        : formatText(null)}
                    </TableCell>
                    <TableCell>
                      {deadline ? (
                        <Badge variant={deadline.tone}>{deadline.label}</Badge>
                      ) : (
                        formatText(null)
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </section>
      )}
    </>
  );
}
