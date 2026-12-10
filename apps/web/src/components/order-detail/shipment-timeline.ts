import type { OrderDetail } from "@amazonxbaj/db";

export type ShipmentPackage = OrderDetail["packages"][number];

export interface ShipmentTimelineStep {
  key: string;
  label: string;
  state: "completed" | "current" | "upcoming";
  timestamp: Date | null;
}

export interface ShipmentException {
  tone: "danger" | "warning" | "neutral";
  title: string;
  description: string;
}

/**
 * Detects shipment-level exceptions from package status and detailedStatus.
 * Never confuses order-level status with shipment-level status.
 */
export function getShipmentException(pkg: ShipmentPackage): ShipmentException | null {
  const status = pkg.status?.toUpperCase() ?? "";
  const detail = pkg.detailedStatus?.toUpperCase() ?? "";

  if (status === "CANCELLED") {
    return {
      tone: "neutral",
      title: "Shipment cancelled",
      description: "This package shipment was cancelled.",
    };
  }
  if (detail.includes("RETURNED_TO_SELLER") || detail.includes("RTO")) {
    return {
      tone: "danger",
      title: "Returned to seller",
      description: "The carrier is returning or has returned this package to the seller.",
    };
  }
  if (detail.includes("PICKUP_FAILED")) {
    return {
      tone: "danger",
      title: "Pickup failed",
      description: "Carrier pickup was unsuccessful.",
    };
  }
  if (status === "UNDELIVERABLE" || detail.includes("DELIVERY_FAILED")) {
    return {
      tone: "danger",
      title: "Delivery failed",
      description: "The carrier could not deliver this package.",
    };
  }
  if (detail.includes("DELAYED")) {
    return {
      tone: "warning",
      title: "Shipment delayed",
      description: "The carrier reported a delay in transit.",
    };
  }
  if (!pkg.trackingNumber) {
    return {
      tone: "neutral",
      title: "Tracking information unavailable",
      description: "No tracking number has been assigned to this package yet.",
    };
  }
  return null;
}

/**
 * Builds visual timeline steps strictly from actual package statuses and timestamps.
 * Never fabricates timestamps for steps that do not have recorded times.
 */
export function buildShipmentTimeline(
  pkg: ShipmentPackage,
  orderCreatedTime: Date,
): ShipmentTimelineStep[] {
  const status = pkg.status?.toUpperCase() ?? "";
  const detail = pkg.detailedStatus?.toUpperCase() ?? "";

  const isDelivered = status === "DELIVERED";
  const isOutForDelivery = detail.includes("OUT_FOR_DELIVERY");
  const isInTransit = status === "IN_TRANSIT" || isOutForDelivery || isDelivered;
  const isPickedUp =
    pkg.shipTime !== null || detail.includes("PICKED_UP") || status === "SHIPPED" || isInTransit;
  const isCreated = pkg.packageCreatedTime !== null || isPickedUp;

  const steps: ShipmentTimelineStep[] = [
    {
      key: "order_placed",
      label: "Order placed",
      state: "completed",
      timestamp: orderCreatedTime,
    },
    {
      key: "shipment_created",
      label: "Shipment created",
      state: isDelivered || isPickedUp ? "completed" : isCreated ? "current" : "upcoming",
      timestamp: pkg.packageCreatedTime,
    },
    {
      key: "picked_up",
      label: "Picked up",
      state: isInTransit ? "completed" : isPickedUp ? "current" : "upcoming",
      timestamp: pkg.shipTime,
    },
    {
      key: "in_transit",
      label: "In transit",
      state:
        isDelivered || isOutForDelivery
          ? "completed"
          : status === "IN_TRANSIT"
            ? "current"
            : "upcoming",
      timestamp: null,
    },
  ];

  if (isOutForDelivery || isDelivered) {
    steps.push({
      key: "out_for_delivery",
      label: "Out for delivery",
      state: isDelivered ? "completed" : "current",
      timestamp: null,
    });
  }

  steps.push({
    key: "delivered",
    label: "Delivered",
    state: isDelivered ? "completed" : "upcoming",
    timestamp: null,
  });

  return steps;
}
