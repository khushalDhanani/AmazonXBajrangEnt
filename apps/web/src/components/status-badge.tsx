import type { DeliveryState, ReturnState } from "@amazonxbaj/db";
import type { FulfillmentStatus, PackageStatusCode } from "@amazonxbaj/shared";
import { Badge } from "@/components/ui/badge";

export type StatusTone = "success" | "warning" | "danger" | "info" | "neutral";
export type StatusKind = "order" | "package" | "return" | "delivery";

export interface StatusPresentation {
  label: string;
  tone: StatusTone;
}

const ORDER_STATUS_PRESENTATION: Record<FulfillmentStatus, StatusPresentation> = {
  PENDING_AVAILABILITY: { label: "Pending availability", tone: "neutral" },
  PENDING: { label: "Pending", tone: "neutral" },
  UNSHIPPED: { label: "Unshipped", tone: "warning" },
  PARTIALLY_SHIPPED: { label: "Partially shipped", tone: "info" },
  SHIPPED: { label: "Shipped", tone: "success" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
  UNFULFILLABLE: { label: "Unfulfillable", tone: "danger" },
};

const PACKAGE_STATUS_PRESENTATION: Record<PackageStatusCode, StatusPresentation> = {
  PENDING: { label: "Pending", tone: "neutral" },
  IN_TRANSIT: { label: "In transit", tone: "info" },
  SHIPPED: { label: "Shipped", tone: "info" },
  DELIVERED: { label: "Delivered", tone: "success" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
  UNDELIVERABLE: { label: "Undeliverable", tone: "danger" },
};

/** Derived from synced returns reports; the stored Amazon order status is unchanged. */
const RETURN_STATE_PRESENTATION: Record<ReturnState, StatusPresentation> = {
  RETURNED: { label: "Returned", tone: "danger" },
  PARTIALLY_RETURNED: { label: "Partially returned", tone: "warning" },
};

/** MERCHANT orders from package tracking; FBA orders have no delivery flag in the Orders API. */
const DELIVERY_STATE_PRESENTATION: Record<DeliveryState, StatusPresentation> = {
  DELIVERED: { label: "Delivered", tone: "success" },
  UNKNOWN: { label: "Delivery unknown", tone: "neutral" },
};

const PRESENTATION: Record<StatusKind, Readonly<Record<string, StatusPresentation>>> = {
  order: ORDER_STATUS_PRESENTATION,
  package: PACKAGE_STATUS_PRESENTATION,
  return: RETURN_STATE_PRESENTATION,
  delivery: DELIVERY_STATE_PRESENTATION,
};

export const ORDER_STATUSES = Object.keys(ORDER_STATUS_PRESENTATION) as FulfillmentStatus[];
export const PACKAGE_STATUSES = Object.keys(PACKAGE_STATUS_PRESENTATION) as PackageStatusCode[];

/** Maps a raw Amazon status to a label and tone. Unknown statuses stay neutral with the raw text. */
export function getStatusPresentation(kind: StatusKind, status: string): StatusPresentation {
  const map = PRESENTATION[kind];
  const known = Object.hasOwn(map, status) ? map[status] : undefined;
  return known ?? { label: status, tone: "neutral" };
}

/** Always shows a text label; colour only reinforces it. */
export function StatusBadge({
  kind,
  status,
  className,
}: {
  kind: StatusKind;
  status: string;
  className?: string;
}) {
  const { label, tone } = getStatusPresentation(kind, status);
  return (
    <Badge variant={tone} data-tone={tone} className={className}>
      {label}
    </Badge>
  );
}
