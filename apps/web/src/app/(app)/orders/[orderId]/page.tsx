import { getOrderDetail, getOrderFinanceDetail } from "@amazonxbaj/db";
import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import { OrderCostsPanel } from "@/components/order-costs-panel";
import { PageHeader } from "@/components/page-header";
import { RefreshButton } from "@/components/refresh-button";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { formatGstRateInput, formatPaiseInput } from "@/lib/finance-query";
import { getDb } from "@/server/db";
import { requirePageSession, resolveActiveSellerAccount } from "@/server/session";
import { FinancesSection } from "./_components/finances-section";
import { ItemsSection } from "./_components/items-section";
import { PackagesSection } from "./_components/packages-section";
import { ProceedsSection } from "./_components/proceeds-section";
import { ProfitSection } from "./_components/profit-section";
import { RawPayloadSection } from "./_components/raw-payload-section";
import { ReturnsSection } from "./_components/returns-section";
import { BuyerSection, ProgramsSection, SummarySection } from "./_components/summary-sections";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One load per request, shared by the page and its metadata. Null when not found. */
const loadOrder = cache(async (orderId: string) => {
  if (!UUID_PATTERN.test(orderId)) return null;
  await connection();
  const session = await requirePageSession();
  const db = getDb();
  const { activeAccount } = await resolveActiveSellerAccount(db, session);
  if (!activeAccount) return null;
  const order = await getOrderDetail(db, orderId, activeAccount.id);
  if (!order) return null;
  const finance = await getOrderFinanceDetail(
    db,
    order.sellerAccountId,
    order.amazonOrderId,
    order.items.map((item) => ({
      orderItemId: item.id,
      sku: item.sku,
      asin: item.asin,
      quantityOrdered: item.quantityOrdered,
    })),
    order.fulfillmentStatus,
  );
  return { order, finance };
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ orderId: string }>;
}): Promise<Metadata> {
  const loaded = await loadOrder((await params).orderId);
  return {
    title: loaded
      ? `Order ${loaded.order.amazonOrderId} · Amazon India Seller Dashboard`
      : "Order not found · Amazon India Seller Dashboard",
  };
}

export default async function OrderDetailPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  const loaded = await loadOrder((await params).orderId);
  if (!loaded) {
    notFound();
  }
  const { order, finance } = loaded;
  const programs = order.programs ?? [];
  const costFormSkus = new Set<string>();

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
        <SummarySection order={order} />
        <ProgramsSection programs={programs} />
        <BuyerSection />
        <ItemsSection order={order} />
        <ProceedsSection order={order} />
        <ReturnsSection returns={order.returns} />
        <PackagesSection packages={order.packages} />

        <div className="grid gap-gutter md:col-span-2 xl:col-span-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
          <div className="min-w-0 space-y-gutter">
            <section aria-label="Finances">
              <FinancesSection finance={finance} />
            </section>

            <section aria-label="Profit">
              <ProfitSection profit={finance.profit} transactions={finance.transactions} />
            </section>
          </div>

          <aside aria-label="Items and your costs" className="min-w-0">
            <OrderCostsPanel
              sellerAccountId={order.sellerAccountId}
              amazonOrderId={order.amazonOrderId}
              isReturned={finance.profit.isReturned}
              returnTreatment={finance.profit.returnTreatment}
              items={finance.profit.productChecks.map((check, index) => {
                const item = order.items.find((row) => row.id === check.orderItemId);
                const cost =
                  check.orderSku === null ? undefined : finance.skuCosts.get(check.orderSku);
                // Costs are saved per SKU: only the first item with a SKU gets the form.
                const editsCosts = check.orderSku !== null && !costFormSkus.has(check.orderSku);
                if (check.orderSku !== null) costFormSkus.add(check.orderSku);
                return {
                  key: check.orderItemId ?? `finance-${index}`,
                  editsCosts,
                  ...check,
                  title: item?.title ?? null,
                  quantity: item?.quantityOrdered ?? null,
                  cogsInput: formatPaiseInput(cost?.cogsMinor ?? null),
                  packingInput: formatPaiseInput(cost?.packagingMinor ?? null),
                  gstRateInput: formatGstRateInput(cost?.gstRateBp ?? null),
                  gstMode:
                    cost?.gstMode === "inclusive" || cost?.gstMode === "exclusive"
                      ? cost.gstMode
                      : null,
                };
              })}
            />
          </aside>
        </div>

        <RawPayloadSection orderId={order.id} fetchedAt={order.rawPayloadFetchedAt} />
      </div>
    </>
  );
}
