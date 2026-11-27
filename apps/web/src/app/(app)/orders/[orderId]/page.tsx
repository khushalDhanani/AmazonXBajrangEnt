import { getOrderDetail, type OrderDetail } from "@amazonxbaj/db";
import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/page-header";
import { RefreshButton } from "@/components/refresh-button";
import { StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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

export const metadata: Metadata = { title: "Order · Amazon India Seller Dashboard" };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Program values that replace the v0 IsPrime / IsBusinessOrder flags (Orders API migration guide). */
const PROGRAM_FLAGS = [
  { label: "Prime order", program: "PRIME" },
  { label: "Business order", program: "AMAZON_BUSINESS" },
] as const;

function formatStoredDateTime(value: Date | null): string {
  return value === null ? formatText(null) : formatDateTime(value.toISOString());
}

function Section({
  title,
  className,
  children,
}: {
  title: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Card size="sm" className={className}>
      <CardHeader>
        <CardTitle className="text-lead">{title}</CardTitle>
      </CardHeader>
      <CardContent className="text-body">{children}</CardContent>
    </Card>
  );
}

function Fields({ entries }: { entries: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
      {entries.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="font-medium break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function NoRows({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground">{children}</p>;
}

function itemLabel(order: OrderDetail, orderItemId: string | null): string {
  if (orderItemId === null) {
    return "Order";
  }
  return order.items.find((item) => item.id === orderItemId)?.amazonOrderItemId ?? orderItemId;
}

/** The item's TAX proceeds lines as Amazon reported them (one per subtype, never summed). */
function itemTax(order: OrderDetail, itemId: string): string {
  const lines = order.proceedsLines.filter(
    (line) => line.orderItemId === itemId && line.type === "TAX",
  );
  if (lines.length === 0) return formatText(null);
  return lines
    .map((line) => {
      const amount = formatStoredAmount(line.amountMinor, line.currency);
      return line.subtype ? `${line.subtype} ${amount}` : amount;
    })
    .join("; ");
}

export default async function OrderDetailPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  const { orderId } = await params;
  if (!UUID_PATTERN.test(orderId)) {
    notFound();
  }

  await connection();
  const order = await getOrderDetail(getDb(), orderId);
  if (!order) {
    notFound();
  }

  const programs = order.programs ?? [];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button asChild variant="ghost" className="h-touch md:h-8">
          <Link href="/orders">
            <ArrowLeft aria-hidden="true" />
            Orders
          </Link>
        </Button>
        <RefreshButton />
      </div>

      <PageHeader
        title={<span className="font-mono">{order.amazonOrderId}</span>}
        actions={
          order.displayStatus ? (
            <StatusBadge kind="order" status={order.displayStatus} />
          ) : undefined
        }
      />

      <div className="grid gap-gutter md:grid-cols-2 xl:grid-cols-4">
        <Section title="Summary" className="md:col-span-2">
          <Fields
            entries={[
              ["Purchase date", formatStoredDateTime(order.createdTime)],
              ["Last updated", formatStoredDateTime(order.lastUpdatedTime)],
              ["Seller order ID", formatText(order.sellerOrderId)],
              ["Marketplace", formatText(order.marketplaceId)],
              [
                "Amazon status (as synced)",
                order.fulfillmentStatus ? (
                  <StatusBadge kind="order" status={order.fulfillmentStatus} />
                ) : (
                  formatText(null)
                ),
              ],
              ["Channel", formatText(order.fulfilledBy)],
              ["Service level", formatText(order.serviceLevel)],
              ["Ship by (latest)", formatStoredDateTime(order.shipByLatest)],
              ["Deliver by (latest)", formatStoredDateTime(order.deliverByLatest)],
              ["Order total", formatStoredAmount(order.grandTotalMinor, order.currency)],
              ["Last saved by sync", formatStoredDateTime(order.updatedAt)],
            ]}
          />
        </Section>

        <Section title="Programs and flags">
          <div className="space-y-2">
            <Fields
              entries={PROGRAM_FLAGS.map(({ label, program }) => [
                label,
                programs.includes(program) ? "Yes" : "No",
              ])}
            />
            {programs.length === 0 ? (
              <NoRows>No programs.</NoRows>
            ) : (
              <div className="flex flex-wrap gap-1">
                {programs.map((program) => (
                  <Badge key={program} variant="outline">
                    {program}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        </Section>

        <Section title="Buyer and shipping address">
          <NoRows>
            Not available: this dashboard never requests buyer or recipient data (includedData BUYER
            and RECIPIENT), so nothing is stored or shown.
          </NoRows>
        </Section>

        <Section title="Items" className="md:col-span-2 xl:col-span-4">
          {order.items.length === 0 ? (
            <NoRows>No items stored for this order.</NoRows>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>SKU</TableHead>
                  <TableHead>ASIN</TableHead>
                  <TableHead>Title</TableHead>
                  <TableHead className="text-right">Qty ordered</TableHead>
                  <TableHead className="text-right">Fulfilled</TableHead>
                  <TableHead className="text-right">Unfulfilled</TableHead>
                  <TableHead className="text-right">Unit price</TableHead>
                  <TableHead className="text-right">Tax (proceeds)</TableHead>
                  <TableHead className="text-right">Proceeds total</TableHead>
                  <TableHead>Order item ID</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {order.items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="font-mono">{formatText(item.sku)}</TableCell>
                    <TableCell className="font-mono">{formatText(item.asin)}</TableCell>
                    <TableCell className="max-w-96 truncate" title={item.title ?? undefined}>
                      {formatText(item.title)}
                    </TableCell>
                    <TableCell className="text-right">{formatText(item.quantityOrdered)}</TableCell>
                    <TableCell className="text-right">
                      {formatText(item.quantityFulfilled)}
                    </TableCell>
                    <TableCell className="text-right">
                      {formatText(item.quantityUnfulfilled)}
                    </TableCell>
                    <TableCell className="text-right">
                      {formatStoredAmount(item.unitPriceMinor, item.currency)}
                    </TableCell>
                    <TableCell className="text-right">{itemTax(order, item.id)}</TableCell>
                    <TableCell className="text-right">
                      {formatStoredAmount(item.proceedsTotalMinor, item.currency)}
                    </TableCell>
                    <TableCell className="font-mono">{item.amazonOrderItemId}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>

        <Section title="Proceeds (as reported by Amazon)" className="md:col-span-2">
          {order.proceedsLines.length === 0 ? (
            <NoRows>No proceeds breakdown stored for this order.</NoRows>
          ) : (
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
                    <TableCell className="font-mono">
                      {itemLabel(order, line.orderItemId)}
                    </TableCell>
                    <TableCell>{line.type}</TableCell>
                    <TableCell>{formatText(line.subtype)}</TableCell>
                    <TableCell className="text-right">
                      {formatStoredAmount(line.amountMinor, line.currency)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>

        <Section title="Returns (from returns reports)" className="md:col-span-2 xl:col-span-4">
          {order.returns.length === 0 ? (
            <NoRows>No returns recorded for this order.</NoRows>
          ) : (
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
                {order.returns.map((ret) => (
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
          )}
        </Section>

        <Section title="Packages and tracking" className="md:col-span-2">
          {order.packages.length === 0 ? (
            <NoRows>No packages stored for this order.</NoRows>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Package</TableHead>
                  <TableHead>Carrier</TableHead>
                  <TableHead>Tracking number</TableHead>
                  <TableHead>Service</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Detailed status</TableHead>
                  <TableHead>Shipped</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {order.packages.map((pkg) => (
                  <TableRow key={pkg.id}>
                    <TableCell className="font-mono">{pkg.packageReferenceId}</TableCell>
                    <TableCell>{formatText(pkg.carrier)}</TableCell>
                    <TableCell className="font-mono">{formatText(pkg.trackingNumber)}</TableCell>
                    <TableCell>{formatText(pkg.shippingService)}</TableCell>
                    <TableCell>
                      {pkg.status ? (
                        <StatusBadge kind="package" status={pkg.status} />
                      ) : (
                        formatText(null)
                      )}
                    </TableCell>
                    <TableCell>{formatText(pkg.detailedStatus)}</TableCell>
                    <TableCell>{formatStoredDateTime(pkg.shipTime)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>

        <Section title="Raw SP-API payload" className="md:col-span-2 xl:col-span-4">
          {order.rawPayload === null ? (
            <NoRows>No raw payload stored for this order.</NoRows>
          ) : (
            <details className="group">
              <summary className="cursor-pointer rounded-sm font-medium text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                Show raw JSON (saved {formatStoredDateTime(order.rawPayload.fetchedAt)}, buyer data
                removed)
              </summary>
              <pre className="mt-2 max-h-96 overflow-auto rounded-md bg-muted p-3 font-mono text-caption">
                {JSON.stringify(order.rawPayload.payload, null, 2)}
              </pre>
            </details>
          )}
        </Section>
      </div>
    </>
  );
}
