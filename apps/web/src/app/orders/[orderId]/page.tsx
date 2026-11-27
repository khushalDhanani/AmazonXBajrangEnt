import { getOrderDetail, type OrderDetail } from "@amazonxbaj/db";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { formatDateTime, formatMinorAmount, formatText } from "../../../lib/format";
import { getDb } from "../../../server/db";

export const metadata: Metadata = { title: "Order · Amazon India Seller Dashboard" };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const cellClass = "px-4 py-2";
const headClass = "px-4 py-2 font-medium";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-lg border border-zinc-200 bg-white px-4 py-3 text-sm text-zinc-600">
      {children}
    </p>
  );
}

function Table({ head, children }: { head: ReactNode; children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-zinc-200 bg-white shadow-sm">
      <table className="min-w-full text-left text-sm">
        <thead className="border-b border-zinc-200 bg-zinc-100 text-xs uppercase text-zinc-600">
          <tr>{head}</tr>
        </thead>
        <tbody className="divide-y divide-zinc-100">{children}</tbody>
      </table>
    </div>
  );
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

  const summary: [string, string][] = [
    ["Seller order ID", formatText(order.sellerOrderId)],
    ["Marketplace", formatText(order.marketplaceId)],
    ["Created", formatDateTime(order.createdTime)],
    ["Last updated", formatDateTime(order.lastUpdatedTime)],
    ["Fulfillment status", formatText(order.fulfillmentStatus)],
    ["Fulfilled by", formatText(order.fulfilledBy)],
    ["Service level", formatText(order.serviceLevel)],
    ["Ship by (latest)", formatDateTime(order.shipByLatest)],
    ["Deliver by (latest)", formatDateTime(order.deliverByLatest)],
    ["Programs", order.programs?.length ? order.programs.join(", ") : "—"],
    ["Grand total", formatMinorAmount(order.grandTotalMinor, order.currency)],
    ["Last saved by sync", formatDateTime(order.updatedAt)],
  ];

  return (
    <main className="min-h-screen bg-zinc-50 p-6 text-zinc-900">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="space-y-2">
          <Link href="/orders" className="text-sm text-zinc-600 hover:underline">
            ← Orders
          </Link>
          <h1 className="font-mono text-xl font-semibold tracking-tight">{order.amazonOrderId}</h1>
        </header>

        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border border-zinc-200 bg-white px-6 py-4 text-sm shadow-sm sm:grid-cols-2 lg:grid-cols-3">
          {summary.map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs uppercase text-zinc-500">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>

        <Section title="Items">
          {order.items.length === 0 ? (
            <Empty>No items stored for this order.</Empty>
          ) : (
            <Table
              head={
                <>
                  <th className={headClass}>Order item ID</th>
                  <th className={headClass}>SKU</th>
                  <th className={headClass}>ASIN</th>
                  <th className={headClass}>Title</th>
                  <th className={`${headClass} text-right`}>Ordered</th>
                  <th className={`${headClass} text-right`}>Fulfilled</th>
                  <th className={`${headClass} text-right`}>Unfulfilled</th>
                  <th className={`${headClass} text-right`}>Unit price</th>
                  <th className={`${headClass} text-right`}>Proceeds total</th>
                </>
              }
            >
              {order.items.map((item) => (
                <tr key={item.id}>
                  <td className={`${cellClass} font-mono`}>{item.amazonOrderItemId}</td>
                  <td className={`${cellClass} font-mono`}>{formatText(item.sku)}</td>
                  <td className={`${cellClass} font-mono`}>{formatText(item.asin)}</td>
                  <td className={cellClass}>{formatText(item.title)}</td>
                  <td className={`${cellClass} text-right`}>{formatText(item.quantityOrdered)}</td>
                  <td className={`${cellClass} text-right`}>
                    {formatText(item.quantityFulfilled)}
                  </td>
                  <td className={`${cellClass} text-right`}>
                    {formatText(item.quantityUnfulfilled)}
                  </td>
                  <td className={`${cellClass} whitespace-nowrap text-right`}>
                    {formatMinorAmount(item.unitPriceMinor, item.currency)}
                  </td>
                  <td className={`${cellClass} whitespace-nowrap text-right`}>
                    {formatMinorAmount(item.proceedsTotalMinor, item.currency)}
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Section>

        <Section title="Proceeds breakdown (as reported by Amazon)">
          {order.proceedsLines.length === 0 ? (
            <Empty>No proceeds breakdown stored for this order.</Empty>
          ) : (
            <Table
              head={
                <>
                  <th className={headClass}>Applies to</th>
                  <th className={headClass}>Type</th>
                  <th className={headClass}>Subtype</th>
                  <th className={`${headClass} text-right`}>Amount</th>
                </>
              }
            >
              {order.proceedsLines.map((line) => (
                <tr key={line.id}>
                  <td className={`${cellClass} font-mono`}>{itemLabel(order, line.orderItemId)}</td>
                  <td className={cellClass}>{line.type}</td>
                  <td className={cellClass}>{formatText(line.subtype)}</td>
                  <td className={`${cellClass} whitespace-nowrap text-right`}>
                    {formatMinorAmount(line.amountMinor, line.currency)}
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Section>

        <Section title="Packages">
          {order.packages.length === 0 ? (
            <Empty>No packages stored for this order.</Empty>
          ) : (
            <Table
              head={
                <>
                  <th className={headClass}>Package reference</th>
                  <th className={headClass}>Carrier</th>
                  <th className={headClass}>Tracking number</th>
                  <th className={headClass}>Shipping service</th>
                  <th className={headClass}>Status</th>
                  <th className={headClass}>Detailed status</th>
                  <th className={headClass}>Created</th>
                  <th className={headClass}>Shipped</th>
                </>
              }
            >
              {order.packages.map((pkg) => (
                <tr key={pkg.id}>
                  <td className={`${cellClass} font-mono`}>{pkg.packageReferenceId}</td>
                  <td className={cellClass}>{formatText(pkg.carrier)}</td>
                  <td className={`${cellClass} font-mono`}>{formatText(pkg.trackingNumber)}</td>
                  <td className={cellClass}>{formatText(pkg.shippingService)}</td>
                  <td className={cellClass}>{formatText(pkg.status)}</td>
                  <td className={cellClass}>{formatText(pkg.detailedStatus)}</td>
                  <td className={`${cellClass} whitespace-nowrap`}>
                    {formatDateTime(pkg.packageCreatedTime)}
                  </td>
                  <td className={`${cellClass} whitespace-nowrap`}>
                    {formatDateTime(pkg.shipTime)}
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Section>
      </div>
    </main>
  );
}
