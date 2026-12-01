import { listOrdersAwaitingReturnMark } from "@amazonxbaj/db";
import type { Metadata } from "next";
import { connection } from "next/server";
import { PageHeader } from "@/components/page-header";
import { RefreshButton } from "@/components/refresh-button";
import { ReturnsToMarkTable, type ReturnToMarkRow } from "@/components/returns-to-mark-table";
import { formatDateTime, NOT_AVAILABLE } from "@/lib/format";
import { getDb } from "@/server/db";
import { requirePageSession, resolveActiveSellerAccount } from "@/server/session";

export const metadata: Metadata = { title: "Returns to mark · Amazon India Seller Dashboard" };

export default async function ReturnsToMarkPage() {
  await connection();
  const session = await requirePageSession();
  const db = getDb();
  const { activeAccount } = await resolveActiveSellerAccount(db, session);
  const orders = activeAccount ? await listOrdersAwaitingReturnMark(db, activeAccount.id) : [];
  const rows: ReturnToMarkRow[] = activeAccount
    ? orders.map((order) => ({
        id: order.id,
        sellerAccountId: activeAccount.id,
        amazonOrderId: order.amazonOrderId,
        purchasedLabel: formatDateTime(order.createdTime.toISOString()),
        items: order.items.map((item) => ({
          sku: item.sku ?? NOT_AVAILABLE,
          returnedLabel:
            item.returnedQuantity === null
              ? `Not known: marking treats all ${item.quantityOrdered ?? "?"} unit(s) as returned`
              : `${item.returnedQuantity} / ${item.quantityOrdered ?? NOT_AVAILABLE}`,
        })),
      }))
    : [];

  return (
    <>
      <PageHeader
        title="Returns to mark"
        description="Returned orders whose profit waits for your mark: were the returned units' COGS and packing recovered or lost? The mark applies to the whole order; change it later on the order page."
        actions={<RefreshButton />}
      />
      <ReturnsToMarkTable rows={rows} />
    </>
  );
}
