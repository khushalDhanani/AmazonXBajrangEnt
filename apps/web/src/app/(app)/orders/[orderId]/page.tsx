import { getOrderDetail, type OrderDetail } from "@amazonxbaj/db";
import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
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

function formatStoredDateTime(value: Date | null): string {
  return value === null ? formatText(null) : formatDateTime(value.toISOString());
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-title">{title}</CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function NoRows({ children }: { children: ReactNode }) {
  return <p className="text-body text-muted-foreground">{children}</p>;
}

function itemLabel(order: OrderDetail, orderItemId: string | null): string {
  if (orderItemId === null) {
    return "Order";
  }
  return order.items.find((item) => item.id === orderItemId)?.amazonOrderItemId ?? orderItemId;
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

  const summary: [string, ReactNode][] = [
    ["Seller order ID", formatText(order.sellerOrderId)],
    ["Marketplace", formatText(order.marketplaceId)],
    ["Created", formatStoredDateTime(order.createdTime)],
    ["Last updated", formatStoredDateTime(order.lastUpdatedTime)],
    [
      "Fulfillment status",
      order.fulfillmentStatus ? (
        <StatusBadge kind="order" status={order.fulfillmentStatus} />
      ) : (
        formatText(null)
      ),
    ],
    ["Fulfilled by", formatText(order.fulfilledBy)],
    ["Service level", formatText(order.serviceLevel)],
    ["Ship by (latest)", formatStoredDateTime(order.shipByLatest)],
    ["Deliver by (latest)", formatStoredDateTime(order.deliverByLatest)],
    ["Programs", order.programs?.length ? order.programs.join(", ") : formatText(null)],
    ["Grand total", formatStoredAmount(order.grandTotalMinor, order.currency)],
    ["Last saved by sync", formatStoredDateTime(order.updatedAt)],
  ];

  return (
    <>
      <div>
        <Button asChild variant="ghost" className="h-touch md:h-8">
          <Link href="/orders">
            <ArrowLeft aria-hidden="true" />
            Orders
          </Link>
        </Button>
      </div>

      <PageHeader title={<span className="font-mono">{order.amazonOrderId}</span>} />

      <Card>
        <CardContent>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-body sm:grid-cols-2 lg:grid-cols-3">
            {summary.map(([label, value]) => (
              <div key={label} className="space-y-0.5">
                <dt className="text-caption text-muted-foreground">{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>

      <Section title="Items">
        {order.items.length === 0 ? (
          <NoRows>No items stored for this order.</NoRows>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Order item ID</TableHead>
                <TableHead>SKU</TableHead>
                <TableHead>ASIN</TableHead>
                <TableHead>Title</TableHead>
                <TableHead className="text-right">Ordered</TableHead>
                <TableHead className="text-right">Fulfilled</TableHead>
                <TableHead className="text-right">Unfulfilled</TableHead>
                <TableHead className="text-right">Unit price</TableHead>
                <TableHead className="text-right">Proceeds total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {order.items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="font-mono">{item.amazonOrderItemId}</TableCell>
                  <TableCell className="font-mono">{formatText(item.sku)}</TableCell>
                  <TableCell className="font-mono">{formatText(item.asin)}</TableCell>
                  <TableCell>{formatText(item.title)}</TableCell>
                  <TableCell className="text-right">{formatText(item.quantityOrdered)}</TableCell>
                  <TableCell className="text-right">{formatText(item.quantityFulfilled)}</TableCell>
                  <TableCell className="text-right">
                    {formatText(item.quantityUnfulfilled)}
                  </TableCell>
                  <TableCell className="text-right">
                    {formatStoredAmount(item.unitPriceMinor, item.currency)}
                  </TableCell>
                  <TableCell className="text-right">
                    {formatStoredAmount(item.proceedsTotalMinor, item.currency)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>

      <Section title="Proceeds breakdown (as reported by Amazon)">
        {order.proceedsLines.length === 0 ? (
          <NoRows>No proceeds breakdown stored for this order.</NoRows>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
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
        )}
      </Section>

      <Section title="Packages">
        {order.packages.length === 0 ? (
          <NoRows>No packages stored for this order.</NoRows>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Package reference</TableHead>
                <TableHead>Carrier</TableHead>
                <TableHead>Tracking number</TableHead>
                <TableHead>Shipping service</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Detailed status</TableHead>
                <TableHead>Created</TableHead>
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
                  <TableCell>{formatStoredDateTime(pkg.packageCreatedTime)}</TableCell>
                  <TableCell>{formatStoredDateTime(pkg.shipTime)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>
    </>
  );
}
