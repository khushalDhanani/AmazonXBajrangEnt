import type { DerivedDisplayStatus } from "@amazonxbaj/db";
import type { FulfillmentStatus, PackageStatusCode } from "@amazonxbaj/shared";
import { Badge } from "@/components/ui/badge";

export type StatusTone = "success" | "warning" | "danger" | "info" | "neutral";
export type StatusKind = "order" | "package";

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

/**
 * Displayed-status values derived from returns reports and package tracking (DERIVED_DISPLAY_STATUSES
 * in @amazonxbaj/db). Amazon's stored status is never changed.
 */
const DERIVED_STATUS_PRESENTATION: Record<DerivedDisplayStatus, StatusPresentation> = {
  RETURNED: { label: "Returned", tone: "danger" },
  PARTIALLY_RETURNED: { label: "Partially returned", tone: "warning" },
  DELIVERED: { label: "Delivered", tone: "success" },
};

const PRESENTATION: Record<StatusKind, Readonly<Record<string, StatusPresentation>>> = {
  order: { ...ORDER_STATUS_PRESENTATION, ...DERIVED_STATUS_PRESENTATION },
  package: PACKAGE_STATUS_PRESENTATION,
};

export const ORDER_STATUSES = Object.keys(ORDER_STATUS_PRESENTATION) as FulfillmentStatus[];
/** Derived statuses the order list can show and filter on, after Amazon's own statuses. */
export const DERIVED_ORDER_STATUSES = Object.keys(
  DERIVED_STATUS_PRESENTATION,
) as DerivedDisplayStatus[];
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
