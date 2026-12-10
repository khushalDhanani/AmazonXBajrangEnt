import type { OrderDetail } from "@amazonxbaj/db";
import { getStatusPresentation, StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { formatText } from "@/lib/format";
import { formatStoredDateTime } from "./section";

function formatFulfilmentType(fulfilledBy: string | null): string {
  if (fulfilledBy === "MERCHANT") return "Seller (MERCHANT)";
  if (fulfilledBy === "AMAZON") return "Amazon (FBA)";
  return formatText(fulfilledBy);
}

/**
 * Operations header: Order ID, order & shipment status badges, purchase & delivery dates,
 * marketplace/sales channel, fulfilment type, and programs.
 */
export function OrderHeader({
  order,
  marketplace,
}: {
  order: OrderDetail;
  marketplace: string | null;
}) {
  const primary = order.displayStatus ?? order.fulfillmentStatus;
  const packageStatuses = [
    ...new Set(order.packages.map((pkg) => pkg.status).filter((s): s is string => s !== null)),
  ];
  const secondaryAmazon =
    order.fulfillmentStatus && order.fulfillmentStatus !== primary
      ? getStatusPresentation("order", order.fulfillmentStatus).label
      : null;

  const meta: [string, string][] = [
    ["Purchase date", formatStoredDateTime(order.createdTime)],
    ["Marketplace", formatText(marketplace)],
    ["Sales channel", formatText(marketplace)],
    ["Fulfilment type", formatFulfilmentType(order.fulfilledBy)],
    ["Service level", formatText(order.serviceLevel)],
    ["Expected delivery", formatStoredDateTime(order.deliverByLatest)],
  ];
  const programs = order.programs ?? [];

  return (
    <header className="rounded-xl border bg-card p-4 shadow-xs sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="text-caption font-medium text-muted-foreground">Order ID</div>
          <h1 className="font-mono text-heading font-semibold tracking-tight text-foreground break-all">
            {order.amazonOrderId}
          </h1>
        </div>
        <div className="flex flex-col items-start sm:items-end gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            {primary ? <StatusBadge kind="order" status={primary} /> : null}
            {packageStatuses.map((pkgStatus) => (
              <StatusBadge key={pkgStatus} kind="package" status={pkgStatus} />
            ))}
          </div>
          {secondaryAmazon ? (
            <span className="text-caption text-muted-foreground">Amazon: {secondaryAmazon}</span>
          ) : null}
        </div>
      </div>

      <dl
        aria-label="Order facts"
        className="grid grid-cols-2 gap-x-6 gap-y-3 border-t pt-3.5 text-caption sm:grid-cols-3 lg:grid-cols-6"
      >
        {meta.map(([label, value]) => (
          <div key={label} className="space-y-0.5">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-medium text-foreground">{value}</dd>
          </div>
        ))}
      </dl>

      {order.shipByLatest || programs.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-caption">
          {order.shipByLatest ? (
            <div className="flex items-center gap-1.5 text-muted-foreground">
              <span>Ship by:</span>
              <span className="font-medium text-foreground">
                {formatStoredDateTime(order.shipByLatest)}
              </span>
            </div>
          ) : null}
          {programs.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-muted-foreground">Programs:</span>
              {programs.map((program) => (
                <Badge key={program} variant="outline" className="font-normal">
                  {program}
                </Badge>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </header>
  );
}
