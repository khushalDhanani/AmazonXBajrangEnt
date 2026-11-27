import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  getStatusPresentation,
  ORDER_STATUSES,
  PACKAGE_STATUSES,
  StatusBadge,
} from "../components/status-badge";

const LISTED_ORDER_STATUSES = [
  "PENDING_AVAILABILITY",
  "PENDING",
  "UNSHIPPED",
  "PARTIALLY_SHIPPED",
  "SHIPPED",
  "CANCELLED",
  "UNFULFILLABLE",
];
const LISTED_PACKAGE_STATUSES = [
  "PENDING",
  "IN_TRANSIT",
  "SHIPPED",
  "DELIVERED",
  "CANCELLED",
  "UNDELIVERABLE",
];

describe("getStatusPresentation", () => {
  it("covers exactly the listed order and package statuses", () => {
    expect([...ORDER_STATUSES].sort()).toEqual([...LISTED_ORDER_STATUSES].sort());
    expect([...PACKAGE_STATUSES].sort()).toEqual([...LISTED_PACKAGE_STATUSES].sort());
  });

  it("maps every order status to a readable label and a tone", () => {
    expect(LISTED_ORDER_STATUSES.map((status) => getStatusPresentation("order", status))).toEqual([
      { label: "Pending availability", tone: "neutral" },
      { label: "Pending", tone: "neutral" },
      { label: "Unshipped", tone: "warning" },
      { label: "Partially shipped", tone: "info" },
      { label: "Shipped", tone: "success" },
      { label: "Cancelled", tone: "neutral" },
      { label: "Unfulfillable", tone: "danger" },
    ]);
  });

  it("maps every package status to a readable label and a tone", () => {
    expect(
      LISTED_PACKAGE_STATUSES.map((status) => getStatusPresentation("package", status)),
    ).toEqual([
      { label: "Pending", tone: "neutral" },
      { label: "In transit", tone: "info" },
      { label: "Shipped", tone: "info" },
      { label: "Delivered", tone: "success" },
      { label: "Cancelled", tone: "neutral" },
      { label: "Undeliverable", tone: "danger" },
    ]);
  });

  it("falls back to neutral with the raw text for unknown statuses", () => {
    expect(getStatusPresentation("order", "SOME_NEW_STATUS")).toEqual({
      label: "SOME_NEW_STATUS",
      tone: "neutral",
    });
    expect(getStatusPresentation("order", "IN_TRANSIT")).toEqual({
      label: "IN_TRANSIT",
      tone: "neutral",
    });
    expect(getStatusPresentation("package", "constructor")).toEqual({
      label: "constructor",
      tone: "neutral",
    });
  });
});

describe("derived return and delivery states", () => {
  it("labels return states and delivery states with a tone", () => {
    expect(getStatusPresentation("return", "PARTIALLY_RETURNED")).toEqual({
      label: "Partially returned",
      tone: "warning",
    });
    expect(getStatusPresentation("return", "RETURNED")).toEqual({
      label: "Returned",
      tone: "danger",
    });
    expect(getStatusPresentation("delivery", "DELIVERED")).toEqual({
      label: "Delivered",
      tone: "success",
    });
    expect(getStatusPresentation("delivery", "UNKNOWN")).toEqual({
      label: "Delivery unknown",
      tone: "neutral",
    });
    // Derived kinds never accept Amazon order statuses.
    expect(getStatusPresentation("return", "SHIPPED")).toEqual({
      label: "SHIPPED",
      tone: "neutral",
    });
  });
});

describe("StatusBadge", () => {
  it("always renders the text label alongside the tone classes", () => {
    const html = renderToStaticMarkup(
      createElement(StatusBadge, { kind: "order", status: "UNSHIPPED" }),
    );
    expect(html).toContain(">Unshipped<");
    expect(html).toContain('data-tone="warning"');
    expect(html).toContain("bg-status-warning-bg");
    expect(html).toContain("text-status-warning-fg");
  });

  it("renders unknown statuses as neutral raw text", () => {
    const html = renderToStaticMarkup(
      createElement(StatusBadge, { kind: "package", status: "LOST" }),
    );
    expect(html).toContain(">LOST<");
    expect(html).toContain('data-tone="neutral"');
    expect(html).toContain("bg-status-neutral-bg");
  });
});
