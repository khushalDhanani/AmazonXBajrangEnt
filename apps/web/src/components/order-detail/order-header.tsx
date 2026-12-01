import type { OrderDetail } from "@amazonxbaj/db";
import { PageHeader } from "@/components/page-header";
import { getStatusPresentation, StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { formatCode, formatText } from "@/lib/format";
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
    <div className="space-y-2">
      <PageHeader
        title={<span className="font-mono">{order.amazonOrderId}</span>}
        actions={
          primary ? (
            <div className="flex flex-col items-end gap-0.5">
              <StatusBadge kind="order" status={primary} />
              {secondary.length > 0 ? (
                <span className="text-caption text-muted-foreground">{secondary.join(" · ")}</span>
              ) : null}
            </div>
          ) : undefined
        }
      />
      <dl
        aria-label="Order facts"
        className="flex flex-wrap gap-x-4 gap-y-1 text-caption text-muted-foreground"
      >
        {meta.map(([label, value]) => (
          <div key={label} className="flex gap-1">
            <dt>{label}:</dt>
            <dd className="font-medium text-foreground">{value}</dd>
          </div>
        ))}
        {programs.length > 0 ? (
          <div className="flex items-center gap-1">
            <dt>Programs:</dt>
            <dd className="flex flex-wrap gap-1">
              {programs.map((program) => (
                <Badge key={program} variant="outline" title={program}>
                  {formatCode(program)}
                </Badge>
              ))}
            </dd>
          </div>
        ) : null}
      </dl>
    </div>
  );
}
