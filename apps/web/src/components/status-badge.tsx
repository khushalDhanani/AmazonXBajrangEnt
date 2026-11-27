import type { FulfillmentStatus, PackageStatusCode } from "@amazonxbaj/shared";
import { cn } from "@/lib/utils";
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

const PRESENTATION: Record<StatusKind, Readonly<Record<string, StatusPresentation>>> = {
  order: ORDER_STATUS_PRESENTATION,
  package: PACKAGE_STATUS_PRESENTATION,
};

export const ORDER_STATUSES = Object.keys(ORDER_STATUS_PRESENTATION) as FulfillmentStatus[];
export const PACKAGE_STATUSES = Object.keys(PACKAGE_STATUS_PRESENTATION) as PackageStatusCode[];

export const STATUS_TONE_CLASSES: Record<StatusTone, string> = {
  success: "border-status-success-border bg-status-success-bg text-status-success-fg",
  warning: "border-status-warning-border bg-status-warning-bg text-status-warning-fg",
  danger: "border-status-danger-border bg-status-danger-bg text-status-danger-fg",
  info: "border-status-info-border bg-status-info-bg text-status-info-fg",
  neutral: "border-status-neutral-border bg-status-neutral-bg text-status-neutral-fg",
};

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
    <Badge variant="outline" data-tone={tone} className={cn(STATUS_TONE_CLASSES[tone], className)}>
      {label}
    </Badge>
  );
}
