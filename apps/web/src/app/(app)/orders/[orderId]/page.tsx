import {
  getOrderDetail,
  getOrderDetailByAmazonOrderId,
  getOrderFinanceDetail,
} from "@amazonxbaj/db";
import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { cache, Suspense } from "react";
import { DetailsGroup } from "@/components/order-detail/details-group";
import { buildItemCostRows } from "@/components/order-detail/item-rows";
import { ItemsCostsTable } from "@/components/order-detail/items-costs-table";
import { OrderHeader } from "@/components/order-detail/order-header";
import { OrderKpiStrip } from "@/components/order-detail/order-kpi-strip";
import { ProfitCard } from "@/components/order-detail/profit-card";
import { ReturnTreatment } from "@/components/order-detail/return-treatment";
import { Section } from "@/components/order-detail/section";
import { ShipmentSection } from "@/components/order-detail/shipment-section";
import { RefreshButton } from "@/components/refresh-button";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatStoredAmount } from "@/lib/format";
import { safeOrdersReturnTo } from "@/lib/orders-query";
import { getDb } from "@/server/db";
import { marketplaceDisplayName } from "@/server/marketplace";
import { requirePageSession, resolveActiveSellerAccount } from "@/server/session";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AMAZON_ORDER_ID_PATTERN = /^\d{3}-\d{7}-\d{7}$/;

/** The order for the active seller account, once per request; null when not found. */
const loadOrder = cache(async (orderId: string) => {
  const isUuid = UUID_PATTERN.test(orderId);
  const isAmazonId = !isUuid && AMAZON_ORDER_ID_PATTERN.test(orderId);
  if (!isUuid && !isAmazonId) return null;
  await connection();
  const session = await requirePageSession();
  const db = getDb();
  const { activeAccount } = await resolveActiveSellerAccount(db, session);
  if (!activeAccount) return null;
  return isUuid
    ? getOrderDetail(db, orderId, activeAccount.id)
    : getOrderDetailByAmazonOrderId(db, orderId, activeAccount.id);
});

type LoadedOrder = NonNullable<Awaited<ReturnType<typeof loadOrder>>>;

const loadFinance = cache((order: LoadedOrder) =>
  getOrderFinanceDetail(
    getDb(),
    order.sellerAccountId,
    order.amazonOrderId,
    order.items.map((item) => ({
      orderItemId: item.id,
      amazonOrderItemId: item.amazonOrderItemId,
      sku: item.sku,
      asin: item.asin,
      quantityOrdered: item.quantityOrdered,
    })),
    order.fulfillmentStatus,
  ),
);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ orderId: string }>;
}): Promise<Metadata> {
  const order = await loadOrder((await params).orderId);
  return {
    title: order
      ? `Order ${order.amazonOrderId} · Amazon India Seller Dashboard`
      : "Order not found · Amazon India Seller Dashboard",
  };
}

/** Sections that need the Finances data; streamed after the header. */
async function FinanceSections({ order }: { order: LoadedOrder }) {
  const finance = await loadFinance(order);
  return (
    <>
      <OrderKpiStrip finance={finance} />
      <div className="grid gap-gutter lg:grid-cols-12 lg:items-start">
        <div className="lg:col-span-7">
          <ProfitCard finance={finance} />
        </div>
        <div className="lg:col-span-5">
          <ShipmentSection
            packages={order.packages}
            orderCreatedTime={order.createdTime}
            deliverByLatest={order.deliverByLatest}
          />
        </div>
      </div>
      <Section title="Product information">
        <div className="space-y-3">
          <ItemsCostsTable
            rows={buildItemCostRows(order, finance)}
            sellerAccountId={order.sellerAccountId}
            amazonOrderId={order.amazonOrderId}
            orderLevelCharges={
              finance.profit.unattributedNetMinor === null
                ? null
                : formatStoredAmount(
                    finance.profit.unattributedNetMinor,
                    finance.profit.currency ?? "INR",
                  )
            }
          />
          {finance.profit.isReturned ? (
            <ReturnTreatment
              sellerAccountId={order.sellerAccountId}
              amazonOrderId={order.amazonOrderId}
              treatment={finance.profit.returnTreatment}
            />
          ) : null}
        </div>
      </Section>
      <DetailsGroup order={order} finance={finance} />
    </>
  );
}

function FinanceSkeleton() {
  return (
    <div role="status" aria-label="Loading profit and costs…" className="space-y-gutter">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Skeleton className="h-28 w-full rounded-xl" />
        <Skeleton className="h-28 w-full rounded-xl" />
        <Skeleton className="h-28 w-full rounded-xl" />
        <Skeleton className="h-28 w-full rounded-xl" />
      </div>
      <div className="grid gap-gutter lg:grid-cols-12">
        <Skeleton className="h-64 w-full rounded-xl lg:col-span-7" />
        <Skeleton className="h-64 w-full rounded-xl lg:col-span-5" />
      </div>
      <Skeleton className="h-44 w-full rounded-xl" />
    </div>
  );
}

export default async function OrderDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Resolved before anything streams, so an unknown order keeps its 404 status.
  const order = await loadOrder((await params).orderId);
  if (!order) {
    notFound();
  }
  const backHref = safeOrdersReturnTo((await searchParams).returnTo);

  return (
    <div className="space-y-gutter">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button asChild variant="ghost" className="h-touch md:h-8">
          <Link href={backHref}>
            <ArrowLeft aria-hidden="true" />
            Orders
          </Link>
        </Button>
        <RefreshButton />
      </div>
      <OrderHeader order={order} marketplace={marketplaceDisplayName(order.marketplaceId)} />
      <Suspense fallback={<FinanceSkeleton />}>
        <FinanceSections order={order} />
      </Suspense>
    </div>
  );
}
