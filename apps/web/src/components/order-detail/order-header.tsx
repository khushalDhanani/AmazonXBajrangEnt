import type { OrderDetail } from "@amazonxbaj/db";
import { getStatusPresentation, StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { formatText } from "@/lib/format";
import { formatStoredDateTime } from "./section";

/**
 * Order ID, one status (the derived display status), and the Amazon fulfillment and package
 * statuses as secondary text only where they say something different.
 */
export function OrderHeader({
  order,
  marketplace,
}: {
  order: OrderDetail;
  marketplace: string | null;
}) {
  const primary = order.displayStatus ?? order.fulfillmentStatus;
  const primaryLabel = primary ? getStatusPresentation("order", primary).label : null;
  const secondary: string[] = [];
  if (order.fulfillmentStatus && order.fulfillmentStatus !== primary) {
    secondary.push(`Amazon: ${getStatusPresentation("order", order.fulfillmentStatus).label}`);
  }
  const packageLabels = [
    ...new Set(
      order.packages.flatMap((pkg) =>
        pkg.status ? [getStatusPresentation("package", pkg.status).label] : [],
      ),
    ),
  ].filter((label) => label !== primaryLabel);
  if (packageLabels.length > 0) secondary.push(`Package: ${packageLabels.join(", ")}`);

  const meta: [string, string][] = [
    ["Purchased", formatStoredDateTime(order.createdTime)],
    ["Marketplace", formatText(marketplace)],
    ["Channel", formatText(order.fulfilledBy)],
    ["Service level", formatText(order.serviceLevel)],
    ["Ship by", formatStoredDateTime(order.shipByLatest)],
    ["Deliver by", formatStoredDateTime(order.deliverByLatest)],
  ];
  const programs = order.programs ?? [];

  return (
    <header className="rounded-lg border bg-card p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="text-caption font-medium text-muted-foreground">Order ID</div>
          <h1 className="font-mono text-title font-semibold tracking-tight text-foreground">
            {order.amazonOrderId}
          </h1>
        </div>
        {primary ? (
          <div className="flex flex-col items-start sm:items-end gap-1">
            <StatusBadge kind="order" status={primary} />
            {secondary.length > 0 ? (
              <span className="text-caption text-muted-foreground">{secondary.join(" · ")}</span>
            ) : null}
          </div>
        ) : null}
      </div>

      <dl
        aria-label="Order facts"
        className="grid grid-cols-2 gap-x-6 gap-y-2.5 border-t pt-3.5 text-caption sm:grid-cols-3 lg:grid-cols-6"
      >
        {meta.map(([label, value]) => (
          <div key={label} className="space-y-0.5">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-medium text-foreground">{value}</dd>
          </div>
        ))}
      </dl>

      {programs.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 border-t pt-3 text-caption">
          <span className="text-muted-foreground mr-1">Programs:</span>
          {programs.map((program) => (
            <Badge key={program} variant="outline" className="font-normal">
              {program}
            </Badge>
          ))}
        </div>
      ) : null}
    </header>
  );
}
