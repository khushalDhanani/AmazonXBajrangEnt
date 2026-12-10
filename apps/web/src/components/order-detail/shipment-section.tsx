import type { OrderDetail } from "@amazonxbaj/db";
import { RefreshButton } from "@/components/refresh-button";
import { StatusBadge } from "@/components/status-badge";
import { formatText } from "@/lib/format";
import { CopyTextButton } from "./copy-text-button";
import { formatStoredDateTime, Section } from "./section";
import { buildShipmentTimeline, getShipmentException } from "./shipment-timeline";

const EXCEPTION_CLASSES = {
  danger: "border-status-danger-border bg-status-danger-bg text-status-danger-fg",
  warning: "border-status-warning-border bg-status-warning-bg text-status-warning-fg",
  neutral: "border-status-neutral-border bg-status-neutral-bg text-status-neutral-fg",
} as const;

/**
 * Seller-facing shipment tracking experience with carrier overview, visual timeline
 * from actual shipment events, copyable tracking number, and exception alerts.
 */
export function ShipmentSection({
  packages,
  orderCreatedTime,
  deliverByLatest,
}: {
  packages: OrderDetail["packages"];
  orderCreatedTime: Date;
  deliverByLatest: Date | null;
}) {
  return (
    <Section title="Shipment tracking">
      {packages.length === 0 ? (
        <div className="space-y-3">
          <div className="rounded-lg border border-status-neutral-border bg-status-neutral-bg p-3 text-caption text-status-neutral-fg">
            <p className="font-medium">Tracking information unavailable</p>
            <p className="mt-0.5">No shipment packages have been synced for this order yet.</p>
          </div>
          <RefreshButton />
        </div>
      ) : (
        <div className="space-y-4">
          {packages.map((pkg) => {
            const exception = getShipmentException(pkg);
            const timeline = buildShipmentTimeline(pkg, orderCreatedTime);
            return (
              <div key={pkg.id} className="rounded-lg border bg-muted/20 p-3.5 space-y-3.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="text-caption text-muted-foreground">Tracking number</div>
                    {pkg.trackingNumber ? (
                      <CopyTextButton
                        value={pkg.trackingNumber}
                        label={`tracking number ${pkg.trackingNumber}`}
                      />
                    ) : (
                      <div className="font-mono text-body font-medium text-muted-foreground">
                        Unavailable
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {pkg.status ? <StatusBadge kind="package" status={pkg.status} /> : null}
                  </div>
                </div>

                {exception ? (
                  <div
                    role="status"
                    className={`rounded-md border px-3 py-2 text-caption ${EXCEPTION_CLASSES[exception.tone]}`}
                  >
                    <span className="font-semibold">{exception.title}:</span>{" "}
                    <span>{exception.description}</span>
                  </div>
                ) : null}

                <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 border-t pt-3 text-caption">
                  <div>
                    <dt className="text-muted-foreground">Carrier</dt>
                    <dd className="font-medium text-foreground">{formatText(pkg.carrier)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Shipping service</dt>
                    <dd className="font-medium text-foreground">
                      {formatText(pkg.shippingService)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Shipped date</dt>
                    <dd className="font-medium text-foreground">
                      {formatStoredDateTime(pkg.shipTime)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Expected delivery</dt>
                    <dd className="font-medium text-foreground">
                      {formatStoredDateTime(deliverByLatest)}
                    </dd>
                  </div>
                  {pkg.detailedStatus ? (
                    <div className="col-span-2">
                      <dt className="text-muted-foreground">Detailed status</dt>
                      <dd className="font-medium text-foreground">
                        {formatText(pkg.detailedStatus)}
                      </dd>
                    </div>
                  ) : null}
                </dl>

                <div className="border-t pt-3">
                  <div className="mb-2 text-caption font-medium text-muted-foreground">
                    Shipment timeline
                  </div>
                  <ol className="space-y-2">
                    {timeline.map((step) => (
                      <li
                        key={step.key}
                        className="flex items-baseline justify-between gap-3 text-caption"
                      >
                        <div className="flex items-center gap-2">
                          <span
                            aria-hidden="true"
                            className={`inline-block size-2 rounded-full ${
                              step.state === "completed"
                                ? "bg-status-success-fg"
                                : step.state === "current"
                                  ? "bg-primary"
                                  : "bg-border"
                            }`}
                          />
                          <span
                            className={
                              step.state === "upcoming"
                                ? "text-muted-foreground"
                                : "font-medium text-foreground"
                            }
                          >
                            {step.label}
                          </span>
                        </div>
                        {step.timestamp ? (
                          <span className="text-muted-foreground tabular-nums">
                            {formatStoredDateTime(step.timestamp)}
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ol>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5">
                  <RefreshButton />
                  <details className="text-caption">
                    <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                      View package details
                    </summary>
                    <dl className="mt-2 space-y-1 text-caption">
                      <div>
                        <dt className="text-muted-foreground">Package reference</dt>
                        <dd className="font-mono text-foreground break-all">
                          {pkg.packageReferenceId}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Last updated</dt>
                        <dd className="text-foreground">{formatStoredDateTime(pkg.updatedAt)}</dd>
                      </div>
                    </dl>
                  </details>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Section>
  );
}
