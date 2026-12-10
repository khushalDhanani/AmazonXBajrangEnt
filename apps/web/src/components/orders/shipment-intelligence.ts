import type { OrderListPackagePreview } from "@amazonxbaj/db";
import type { StatusTone } from "@/components/status-badge";
import { formatDateTime, formatRelativeDeadline } from "@/lib/format";

export interface ShipmentIndicator {
  label: string;
  tone: StatusTone;
}

export interface AttentionInfo {
  reason: string;
  tone: "danger" | "warning";
  deadlineLabel?: string;
  recommendedAction?: string;
}

const LATE_RISK_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Derives shipment-level progress strictly from package statuses/timestamps (never confusing
 * Amazon order status with package shipment status).
 */
export function deriveShipmentIndicator(
  packages: OrderListPackagePreview[],
  fulfillmentStatus: string | null,
  displayStatus: string | null,
): ShipmentIndicator {
  if (displayStatus === "RETURNED" || displayStatus === "PARTIALLY_RETURNED") {
    return { label: "Returned", tone: "danger" };
  }

  const statuses = packages.map((p) => p.status?.toUpperCase() ?? "");
  const details = packages.map((p) => p.detailedStatus?.toUpperCase() ?? "");

  if (details.some((d) => d.includes("RETURNED_TO_SELLER") || d.includes("RTO"))) {
    return { label: "Returned", tone: "danger" };
  }
  if (
    statuses.some((s) => s === "UNDELIVERABLE") ||
    details.some((d) => d.includes("DELIVERY_FAILED"))
  ) {
    return { label: "Delivery failed", tone: "danger" };
  }
  if (packages.length > 0 && statuses.every((s) => s === "DELIVERED")) {
    return { label: "Delivered", tone: "success" };
  }
  if (details.some((d) => d.includes("OUT_FOR_DELIVERY"))) {
    return { label: "Out for delivery", tone: "info" };
  }
  if (statuses.some((s) => s === "IN_TRANSIT")) {
    return { label: "In transit", tone: "info" };
  }
  if (
    statuses.some((s) => s === "SHIPPED") ||
    details.some((d) => d.includes("PICKED_UP")) ||
    packages.some((p) => p.shipTime !== null)
  ) {
    return { label: "Picked up", tone: "info" };
  }
  if (packages.some((p) => p.packageCreatedTime !== null) || packages.length > 0) {
    return { label: "Shipment created", tone: "neutral" };
  }
  if (
    fulfillmentStatus === "UNSHIPPED" ||
    fulfillmentStatus === "PARTIALLY_SHIPPED" ||
    fulfillmentStatus === "PENDING" ||
    fulfillmentStatus === "PENDING_AVAILABILITY"
  ) {
    return { label: "Awaiting shipment", tone: "warning" };
  }
  return { label: "Tracking unavailable", tone: "neutral" };
}

/**
 * Computes verifiable operational attention info from order deadlines, package exceptions,
 * and return/tracking state. Never marks ordinary unshipped orders as exceptions.
 */
export function deriveAttentionInfo(input: {
  fulfillmentStatus: string | null;
  displayStatus: string | null;
  fulfilledBy: string | null;
  shipByLatestIso: string | null;
  packages: OrderListPackagePreview[];
  nowIso: string;
}): AttentionInfo | null {
  const { fulfillmentStatus, displayStatus, fulfilledBy, shipByLatestIso, packages, nowIso } =
    input;
  const now = new Date(nowIso);

  if (
    (fulfillmentStatus === "UNSHIPPED" || fulfillmentStatus === "PARTIALLY_SHIPPED") &&
    shipByLatestIso
  ) {
    const shipByMs = Date.parse(shipByLatestIso);
    if (!Number.isNaN(shipByMs) && shipByMs - now.getTime() <= LATE_RISK_WINDOW_MS) {
      const deadline = formatRelativeDeadline(shipByLatestIso, now);
      const exact = formatDateTime(shipByLatestIso);
      const overdue = shipByMs <= now.getTime();
      return {
        reason: overdue ? "Missed ship-by deadline" : "Approaching ship-by deadline",
        tone: overdue ? "danger" : "warning",
        deadlineLabel: `${deadline.label} (${exact})`,
        recommendedAction: overdue ? "Dispatch immediately" : "Ship before deadline",
      };
    }
  }

  if (fulfillmentStatus !== "CANCELLED") {
    const details = packages.map((p) => p.detailedStatus?.toUpperCase() ?? "");
    const statuses = packages.map((p) => p.status?.toUpperCase() ?? "");

    if (details.some((d) => d.includes("PICKUP_FAILED"))) {
      return {
        reason: "Pickup failed",
        tone: "danger",
        recommendedAction: "Reschedule carrier pickup",
      };
    }
    if (
      statuses.some((s) => s === "UNDELIVERABLE") ||
      details.some((d) => d.includes("DELIVERY_FAILED"))
    ) {
      return {
        reason: "Delivery failed",
        tone: "danger",
        recommendedAction: "Review shipment details",
      };
    }
    if (details.some((d) => d.includes("RETURNED_TO_SELLER") || d.includes("RTO"))) {
      return {
        reason: "Returned to seller",
        tone: "danger",
        recommendedAction: "Review return treatment",
      };
    }
    if (details.some((d) => d.includes("DELAYED"))) {
      return {
        reason: "Shipment delayed",
        tone: "warning",
        recommendedAction: "Check carrier tracking",
      };
    }
  }

  if (displayStatus === "UNFULFILLABLE") {
    return {
      reason: "Unfulfillable order",
      tone: "danger",
      recommendedAction: "Inspect order details",
    };
  }
  if (displayStatus === "RETURNED" || displayStatus === "PARTIALLY_RETURNED") {
    return {
      reason: displayStatus === "RETURNED" ? "Order returned" : "Partially returned",
      tone: "warning",
      recommendedAction: "Review return treatment",
    };
  }

  const hasTracking = packages.some((p) => Boolean(p.trackingNumber));
  if (
    (fulfillmentStatus === "SHIPPED" || fulfillmentStatus === "PARTIALLY_SHIPPED") &&
    fulfilledBy === "MERCHANT" &&
    !hasTracking
  ) {
    return {
      reason: "Missing tracking number",
      tone: "warning",
      recommendedAction: "Update tracking in Seller Central",
    };
  }

  return null;
}
