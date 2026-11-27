import { listOrders, listOrdersSyncStatus } from "@amazonxbaj/db";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { getStatusPresentation, ORDER_STATUSES, StatusBadge } from "@/components/status-badge";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDateTime, formatStoredAmount, formatText } from "@/lib/format";
import { getDb } from "@/server/db";

export const metadata: Metadata = { title: "Orders · Amazon India Seller Dashboard" };

const ORDER_LIST_LIMIT = 100;

/** The intended filters, shown disabled until filtering is built. */
function OrderFilters() {
  return (
    <fieldset
      disabled
      aria-describedby="order-filters-note"
      className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card shadow-xs p-gutter sm:flex-row sm:flex-wrap sm:items-end"
    >
      <legend className="sr-only">Filter orders</legend>
      <div className="grid gap-1.5 sm:w-64">
        <label htmlFor="order-search" className="text-caption font-medium">
          Search
        </label>
        <Input id="order-search" type="search" placeholder="Order ID or SKU" disabled />
      </div>
      <div className="grid gap-1.5 sm:w-52">
        <label htmlFor="order-status-filter" className="text-caption font-medium">
          Status
        </label>
        <Select disabled>
          <SelectTrigger id="order-status-filter" className="w-full">
            <SelectValue placeholder="All statuses" />
          </SelectTrigger>
          <SelectContent>
            {ORDER_STATUSES.map((status) => (
              <SelectItem key={status} value={status}>
                {getStatusPresentation("order", status).label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-1.5 sm:w-52">
        <label htmlFor="order-ship-by-filter" className="text-caption font-medium">
          Ship by
        </label>
        <Select disabled>
          <SelectTrigger id="order-ship-by-filter" className="w-full">
            <SelectValue placeholder="Any time" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="overdue">Overdue</SelectItem>
            <SelectItem value="due-24h">Due within 24 hours</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <p id="order-filters-note" className="text-caption text-muted-foreground sm:pb-2">
        Filters are coming soon.
      </p>
    </fieldset>
  );
}

export default async function OrdersPage() {
  // Orders come from the database that the worker keeps in sync; render per request.
  await connection();
  const db = getDb();
  const [list, syncStatus] = await Promise.all([
    listOrders(db, { limit: ORDER_LIST_LIMIT }),
    listOrdersSyncStatus(db),
  ]);

  return (
    <>
      <PageHeader
        title="Orders"
        description={
          <ul className="space-y-0.5">
            {syncStatus.length === 0 ? (
              <li>No seller account yet. Run pnpm db:seed, then start the worker.</li>
            ) : (
              syncStatus.map((status) => (
                <li key={status.sellerAccountId}>
                  {status.sellerAccountName}: last successful sync{" "}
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
      />

      <OrderFilters />

      {list.rows.length === 0 ? (
        <EmptyState
          title="No orders synced yet"
          description="Orders appear here after the worker's next successful sync."
        />
      ) : (
        <section aria-labelledby="orders-table-summary" className="space-y-2">
          <p id="orders-table-summary" className="text-body text-muted-foreground">
            {list.total > list.rows.length
              ? `Showing the ${list.rows.length} most recent of ${list.total} orders.`
              : `${list.total} order${list.total === 1 ? "" : "s"}.`}
          </p>
          <div className="rounded-xl border bg-card shadow-xs">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Order ID</TableHead>
                  <TableHead>Seller order ID</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead>Last updated</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Fulfilled by</TableHead>
                  <TableHead className="text-right">Line items</TableHead>
                  <TableHead className="text-right">Grand total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.rows.map((order) => (
                  <TableRow key={order.id}>
                    <TableCell className="font-mono">
                      <Link
                        href={`/orders/${order.id}`}
                        className="rounded-sm text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        {order.amazonOrderId}
                      </Link>
                    </TableCell>
                    <TableCell className="font-mono">{formatText(order.sellerOrderId)}</TableCell>
                    <TableCell>{formatDateTime(order.createdTime.toISOString())}</TableCell>
                    <TableCell>{formatDateTime(order.lastUpdatedTime.toISOString())}</TableCell>
                    <TableCell>
                      {order.fulfillmentStatus ? (
                        <StatusBadge kind="order" status={order.fulfillmentStatus} />
                      ) : (
                        formatText(null)
                      )}
                    </TableCell>
                    <TableCell>{formatText(order.fulfilledBy)}</TableCell>
                    <TableCell className="text-right">{order.lineItemCount}</TableCell>
                    <TableCell className="text-right">
                      {formatStoredAmount(order.grandTotalMinor, order.currency)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
      )}
    </>
  );
}
