import { listOrders, listOrdersSyncStatus } from "@amazonxbaj/db";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { formatDateTime, formatMinorAmount, formatText } from "../../lib/format";
import { getDb } from "../../server/db";

export const metadata: Metadata = { title: "Orders · Amazon India Seller Dashboard" };

const ORDER_LIST_LIMIT = 100;

export default async function OrdersPage() {
  // Orders come from the database that the worker keeps in sync; render per request.
  await connection();
  const db = getDb();
  const [list, syncStatus] = await Promise.all([
    listOrders(db, { limit: ORDER_LIST_LIMIT }),
    listOrdersSyncStatus(db),
  ]);

  return (
    <main className="min-h-screen bg-zinc-50 p-6 text-zinc-900">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="space-y-2">
          <Link href="/" className="text-sm text-zinc-600 hover:underline">
            ← Dashboard
          </Link>
          <h1 className="text-xl font-semibold tracking-tight">Orders</h1>
          <ul className="space-y-1 text-sm text-zinc-600">
            {syncStatus.length === 0 ? (
              <li>No seller account yet. Run pnpm db:seed, then start the worker.</li>
            ) : (
              syncStatus.map((status) => (
                <li key={status.sellerAccountId}>
                  {status.sellerAccountName}: last successful sync{" "}
                  {status.lastSuccessAt ? formatDateTime(status.lastSuccessAt) : "never"}
                  {status.lastError ? (
                    <span className="text-red-700">
                      {" "}
                      · most recent sync attempt failed (see worker logs)
                    </span>
                  ) : null}
                </li>
              ))
            )}
          </ul>
        </header>

        {list.rows.length === 0 ? (
          <p className="rounded-lg border border-zinc-200 bg-white px-6 py-8 text-sm text-zinc-600 shadow-sm">
            No orders synced yet.
          </p>
        ) : (
          <section className="space-y-2">
            <p className="text-sm text-zinc-600">
              {list.total > list.rows.length
                ? `Showing the ${list.rows.length} most recent of ${list.total} orders.`
                : `${list.total} order${list.total === 1 ? "" : "s"}.`}
            </p>
            <div className="overflow-x-auto rounded-lg border border-zinc-200 bg-white shadow-sm">
              <table className="min-w-full text-left text-sm">
                <thead className="border-b border-zinc-200 bg-zinc-100 text-xs uppercase text-zinc-600">
                  <tr>
                    <th className="px-4 py-2 font-medium">Order ID</th>
                    <th className="px-4 py-2 font-medium">Seller order ID</th>
                    <th className="px-4 py-2 font-medium">Created</th>
                    <th className="px-4 py-2 font-medium">Last updated</th>
                    <th className="px-4 py-2 font-medium">Fulfillment status</th>
                    <th className="px-4 py-2 font-medium">Fulfilled by</th>
                    <th className="px-4 py-2 text-right font-medium">Line items</th>
                    <th className="px-4 py-2 text-right font-medium">Grand total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {list.rows.map((order) => (
                    <tr key={order.id}>
                      <td className="px-4 py-2 font-mono">
                        <Link
                          href={`/orders/${order.id}`}
                          className="text-blue-700 hover:underline"
                        >
                          {order.amazonOrderId}
                        </Link>
                      </td>
                      <td className="px-4 py-2 font-mono">{formatText(order.sellerOrderId)}</td>
                      <td className="whitespace-nowrap px-4 py-2">
                        {formatDateTime(order.createdTime)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2">
                        {formatDateTime(order.lastUpdatedTime)}
                      </td>
                      <td className="px-4 py-2">{formatText(order.fulfillmentStatus)}</td>
                      <td className="px-4 py-2">{formatText(order.fulfilledBy)}</td>
                      <td className="px-4 py-2 text-right">{order.lineItemCount}</td>
                      <td className="whitespace-nowrap px-4 py-2 text-right">
                        {formatMinorAmount(order.grandTotalMinor, order.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
