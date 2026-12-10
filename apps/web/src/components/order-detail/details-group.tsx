import type { OrderDetail, OrderFinanceDetail } from "@amazonxbaj/db";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatStoredAmount, formatText } from "@/lib/format";
import { FinanceLedger } from "./finance-ledger";
import { RawPayloadToggle } from "./raw-payload-toggle";
import { formatStoredDateTime } from "./section";

function itemLabel(order: OrderDetail, orderItemId: string | null): string {
  if (orderItemId === null) return "Order";
  return order.items.find((item) => item.id === orderItemId)?.amazonOrderItemId ?? orderItemId;
}

function ProceedsTable({ order }: { order: OrderDetail }) {
  return (
    <div className="space-y-1">
      <h3 className="font-medium">Proceeds (as reported by the Orders API)</h3>
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Applies to</TableHead>
            <TableHead>Type</TableHead>
            <TableHead>Subtype</TableHead>
            <TableHead className="text-right">Amount</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {order.proceedsLines.map((line) => (
            <TableRow key={line.id}>
              <TableCell className="font-mono">{itemLabel(order, line.orderItemId)}</TableCell>
              <TableCell>{line.type}</TableCell>
              <TableCell>{formatText(line.subtype)}</TableCell>
              <TableCell className="text-right">
                {formatStoredAmount(line.amountMinor, line.currency)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function ReturnsTable({ returns }: { returns: OrderDetail["returns"] }) {
  return (
    <div className="space-y-1">
      <h3 className="font-medium">Returns (from returns reports)</h3>
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Return date</TableHead>
            <TableHead>SKU</TableHead>
            <TableHead>ASIN</TableHead>
            <TableHead className="text-right">Qty</TableHead>
            <TableHead>Reason</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Type</TableHead>
            <TableHead>RMA ID</TableHead>
            <TableHead>Return event</TableHead>
            <TableHead className="text-right">Refunded</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {returns.map((ret) => (
            <TableRow key={ret.id}>
              <TableCell>{formatStoredDateTime(ret.returnDate)}</TableCell>
              <TableCell className="font-mono">{ret.sku}</TableCell>
              <TableCell className="font-mono">{formatText(ret.asin)}</TableCell>
              <TableCell className="text-right">{formatText(ret.quantity)}</TableCell>
              <TableCell>{formatText(ret.reason)}</TableCell>
              <TableCell>{formatText(ret.status)}</TableCell>
              <TableCell>{ret.fulfillmentType}</TableCell>
              <TableCell className="font-mono">{formatText(ret.rmaId)}</TableCell>
              <TableCell className="font-mono">{ret.returnEventId}</TableCell>
              <TableCell className="text-right">
                {formatStoredAmount(ret.refundAmountMinor, ret.currency)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/**
 * Secondary order sections: Detailed financial breakdown (proceeds & returns),
 * Finance ledger (Finances API v2024-06-19), and collapsed Technical information.
 */
export function DetailsGroup({
  order,
  finance,
}: {
  order: OrderDetail;
  finance: OrderFinanceDetail;
}) {
  const empty = [
    order.returns.length === 0 ? "No returns" : null,
    order.proceedsLines.length === 0 ? "No proceeds lines" : null,
    order.packages.length === 0 ? "No packages" : null,
    finance.transactions.length === 0 ? "No Finances transactions" : null,
    order.rawPayloadFetchedAt === null ? "No raw payload" : null,
  ].filter((value): value is string => value !== null);

  const hasBreakdown = order.proceedsLines.length > 0 || order.returns.length > 0;

  return (
    <div className="space-y-gutter">
      {hasBreakdown ? (
        <section
          aria-label="Detailed financial breakdown"
          className="rounded-xl border bg-card p-4 shadow-xs space-y-4"
        >
          <h2 className="text-lead font-semibold text-foreground">Detailed financial breakdown</h2>
          {order.proceedsLines.length > 0 ? <ProceedsTable order={order} /> : null}
          {order.returns.length > 0 ? <ReturnsTable returns={order.returns} /> : null}
        </section>
      ) : null}

      {finance.transactions.length > 0 ? (
        <section
          aria-label="Finance ledger"
          className="rounded-xl border bg-card p-4 shadow-xs space-y-3"
        >
          <h2 className="text-lead font-semibold text-foreground">Finance ledger</h2>
          <FinanceLedger finance={finance} />
        </section>
      ) : null}

      <section aria-label="Technical Details">
        <details className="group rounded-xl border bg-card p-4 shadow-xs">
          <summary className="cursor-pointer rounded-sm text-lead font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <h2 className="inline">Technical Details</h2>
          </summary>
          <div className="mt-3 space-y-4 text-body">
            <div className="space-y-1.5">
              <h3 className="text-caption font-semibold uppercase tracking-wide text-muted-foreground">
                Data freshness &amp; sync status
              </h3>
              <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-caption sm:grid-cols-3">
                <div>
                  <dt className="text-muted-foreground">Last updated by Amazon</dt>
                  <dd className="font-medium text-foreground">
                    {formatStoredDateTime(order.lastUpdatedTime)}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Last synchronized</dt>
                  <dd className="font-medium text-foreground">
                    {formatStoredDateTime(order.updatedAt)}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Sync status</dt>
                  <dd className="font-medium text-foreground">
                    {finance.transactions.length > 0
                      ? "Orders & Finances synced"
                      : order.fulfillmentStatus === "CANCELLED"
                        ? "Order synced (no Finances expected)"
                        : "Order synced (Finances pending)"}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="space-y-1.5 border-t pt-3">
              <h3 className="text-caption font-semibold uppercase tracking-wide text-muted-foreground">
                Internal references &amp; identifiers
              </h3>
              <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-caption sm:grid-cols-3">
                <div>
                  <dt className="text-muted-foreground">Internal order ID</dt>
                  <dd className="font-mono text-foreground break-all">{order.id}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Seller order ID</dt>
                  <dd className="font-mono font-medium text-foreground">
                    {formatText(order.sellerOrderId)}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Order total (Orders API)</dt>
                  <dd className="font-mono font-medium text-foreground">
                    {formatStoredAmount(order.grandTotalMinor, order.currency)}
                  </dd>
                </div>
                {order.packages.length > 0 ? (
                  <div className="sm:col-span-3">
                    <dt className="text-muted-foreground">Package identifiers</dt>
                    <dd className="font-mono text-foreground break-all">
                      {order.packages.map((pkg) => pkg.packageReferenceId).join(", ")}
                    </dd>
                  </div>
                ) : null}
              </dl>
            </div>

            {empty.length > 0 ? (
              <p className="border-t pt-3 text-caption text-muted-foreground">
                {empty.join(" · ")}
              </p>
            ) : null}

            {order.rawPayloadFetchedAt !== null ? (
              <div className="space-y-1.5 border-t pt-3">
                <h3 className="text-caption font-semibold uppercase tracking-wide text-muted-foreground">
                  Raw SP-API payload
                </h3>
                <RawPayloadToggle
                  orderId={order.id}
                  label={`Show raw JSON (saved ${formatStoredDateTime(order.rawPayloadFetchedAt)}, buyer data removed)`}
                />
              </div>
            ) : null}

            <p className="text-caption text-muted-foreground">
              Buyer and shipping address: not available. This dashboard never requests buyer or
              recipient data (includedData BUYER and RECIPIENT), so nothing is stored or shown.
            </p>
          </div>
        </details>
      </section>
    </div>
  );
}
