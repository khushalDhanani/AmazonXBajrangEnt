import { getOrderDetail, getOrderFinanceDetail } from "@amazonxbaj/db";
import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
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

export const metadata: Metadata = { title: "Order · Amazon India Seller Dashboard" };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  const session = await requirePageSession();
  const db = getDb();
  const { activeAccount } = await resolveActiveSellerAccount(db, session);
  if (!activeAccount) {
    notFound();
  }
  const order = await getOrderDetail(db, orderId, activeAccount.id);
  if (!order) {
    notFound();
  }

  const finance = await getOrderFinanceDetail(
    db,
    order.sellerAccountId,
    order.amazonOrderId,
    order.items,
    order.fulfillmentStatus,
  );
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
                // Checks list the Orders API items first, in order, then Finances-only products.
                const item = order.items[index];
                const cost =
                  check.orderSku === null ? undefined : finance.skuCosts.get(check.orderSku);
                return {
                  key: `${index}-${check.orderSku ?? check.financeSku ?? "none"}`,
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

        <RawPayloadSection rawPayload={order.rawPayload} />
      </div>
    </>
  );
}
