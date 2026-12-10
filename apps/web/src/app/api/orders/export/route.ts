import { listOrders } from "@amazonxbaj/db";
import { NextResponse } from "next/server";
import { buildOrdersCsv, formatChannelLabel } from "@/components/orders/orders-labels";
import { formatDateTime, formatStoredAmount, formatText } from "@/lib/format";
import { parseOrdersPageState, toOrderListQuery } from "@/lib/orders-query";
import { getServerNow } from "@/server/clock";
import { getDb } from "@/server/db";
import { marketplaceDisplayName } from "@/server/marketplace";
import { requireApiSession, resolveApiSellerAccount } from "@/server/session";

export const MAX_EXPORT_ROWS = 10_000;

export async function GET(request: Request) {
  const session = await requireApiSession();
  if (!session) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const db = getDb();
  const account = await resolveApiSellerAccount(db, session, undefined);
  if (!account.ok) {
    return NextResponse.json({ error: account.error }, { status: account.status });
  }

  const url = new URL(request.url);
  const params: Record<string, string | string[] | undefined> = {};
  for (const key of url.searchParams.keys()) {
    const all = url.searchParams.getAll(key);
    params[key] = all.length > 1 ? all : all[0];
  }

  const state = parseOrdersPageState(params);
  const query = toOrderListQuery(state);
  const result = await listOrders(db, {
    ...query,
    sellerAccountId: account.sellerAccountId,
    limit: MAX_EXPORT_ROWS,
    offset: 0,
    after: undefined,
    before: undefined,
    now: getServerNow(),
  });

  const csv = buildOrdersCsv(
    result.rows.map((order) => ({
      orderId: order.amazonOrderId,
      purchaseDate: formatDateTime(order.createdTime.toISOString()),
      itemsSummary:
        order.itemsPreview
          .map((item) => item.title ?? item.sku ?? item.asin ?? "Item")
          .join(" | ") || "No items",
      unitsLabel: order.unitsOrdered === null ? formatText(null) : String(order.unitsOrdered),
      total: formatStoredAmount(order.grandTotalMinor, order.currency),
      status: order.displayStatus,
      channel: formatChannelLabel(order.fulfilledBy),
      marketplace: formatText(marketplaceDisplayName(order.marketplaceId)),
      trackingSummary: order.packagesPreview
        .map((p) => p.trackingNumber)
        .filter((t): t is string => Boolean(t))
        .join(" | "),
      lastUpdated: formatDateTime(order.lastUpdatedTime.toISOString()),
    })),
  );

  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="orders-filtered.csv"',
      "X-Export-Count": String(result.rows.length),
      "X-Export-Total": String(result.total),
    },
  });
}
