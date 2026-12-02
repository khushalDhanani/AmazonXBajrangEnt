import { getDashboardSummary, type DashboardSummary } from "@amazonxbaj/db";
import { AlarmClock, IndianRupee, PackageOpen, Truck } from "lucide-react";
import Link from "next/link";
import { connection } from "next/server";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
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
import { formatDateTime, formatRelativeDeadline, formatText, NOT_AVAILABLE } from "@/lib/format";
import { getServerNow } from "@/server/clock";
import { getDb } from "@/server/db";
import type { SessionPayload } from "@/server/auth";
import { requirePageSession, resolveActiveSellerAccount } from "@/server/session";

type DashboardState =
  { kind: "unavailable" } | { kind: "no-account" } | { kind: "ready"; summary: DashboardSummary };

async function loadDashboard(now: Date, session: SessionPayload): Promise<DashboardState> {
  try {
    const db = getDb();
    const { activeAccount } = await resolveActiveSellerAccount(db, session);
    if (!activeAccount) return { kind: "no-account" };
    return {
      kind: "ready",
      summary: await getDashboardSummary(db, now, 10, activeAccount.id),
    };
  } catch {
    return { kind: "unavailable" };
  }
}

export default async function DashboardPage() {
  await connection();
  const session = await requirePageSession();
  const now = getServerNow();
  const state = await loadDashboard(now, session);
  const summary = state.kind === "ready" ? state.summary : null;
  // Without a summary the cards say why, never a made-up zero.
  const missingLabel = state.kind === "unavailable" ? NOT_AVAILABLE : "No data yet";
  const missingDescription =
    state.kind === "unavailable" ? "Database unavailable" : "No seller account yet";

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
          value={summary ? String(summary.toShipCount) : undefined}
          missingLabel={missingLabel}
          description={summary ? "Unshipped and partially shipped orders" : missingDescription}
          icon={PackageOpen}
        />
        <StatCard
          label="Late risk"
          value={summary ? String(summary.lateRiskCount) : undefined}
          missingLabel={missingLabel}
          description={summary ? "Ship-by deadline overdue or within 24 hours" : missingDescription}
          icon={AlarmClock}
        />
        <StatCard
          label="In transit"
          value={summary ? String(summary.inTransitCount) : undefined}
          missingLabel={missingLabel}
          description={
            summary ? "Non-returned orders with packages in transit" : missingDescription
          }
          icon={Truck}
        />
        <StatCard
          label="Fees pending"
          value={summary ? String(summary.feesPendingCount) : undefined}
          missingLabel={missingLabel}
          description={summary ? "Non-cancelled orders awaiting transactions" : missingDescription}
          icon={IndianRupee}
          // Same rule as the Finance "Pending finances" filter, so the counts match.
          href={summary ? "/finance?status=pending" : undefined}
        />
      </section>

      {state.kind === "unavailable" ? (
        <ErrorState
          title="Database unavailable"
          message="Could not load shipping and finance metrics. Check that the database is running, then try again."
        />
      ) : state.kind === "no-account" ? (
        <EmptyState
          title="No seller account yet"
          description="Run pnpm db:seed, then start the worker."
        />
      ) : state.summary.toShipOrders.length === 0 ? (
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
                Ordered by earliest ship-by deadline ({state.summary.toShipCount} total to ship)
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
              {state.summary.toShipOrders.map((order) => {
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
