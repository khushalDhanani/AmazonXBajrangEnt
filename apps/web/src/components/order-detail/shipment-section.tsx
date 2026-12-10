import type { OrderDetail } from "@amazonxbaj/db";
import { StatusBadge } from "@/components/status-badge";
import { formatText } from "@/lib/format";
import { formatStoredDateTime, Section } from "./section";

/** Packages and tracking rendered as clean, scannable shipment cards. */
export function ShipmentSection({ packages }: { packages: OrderDetail["packages"] }) {
  return (
    <Section title="Shipment tracking">
      <div className="space-y-3">
        {packages.map((pkg) => (
          <div key={pkg.id} className="rounded-lg border bg-muted/20 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="text-caption text-muted-foreground">Tracking number</div>
                <div className="font-mono text-body font-semibold text-foreground">
                  {formatText(pkg.trackingNumber)}
                </div>
              </div>
              {pkg.status ? <StatusBadge kind="package" status={pkg.status} /> : null}
            </div>

            <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 border-t pt-2.5 text-caption">
              <div>
                <dt className="text-muted-foreground">Carrier</dt>
                <dd className="font-medium text-foreground">{formatText(pkg.carrier)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Service</dt>
                <dd className="font-medium text-foreground">{formatText(pkg.shippingService)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Shipped</dt>
                <dd className="font-medium text-foreground">
                  {formatStoredDateTime(pkg.shipTime)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Detailed status</dt>
                <dd className="font-medium text-foreground">{formatText(pkg.detailedStatus)}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-muted-foreground">Package reference</dt>
                <dd className="font-mono text-muted-foreground break-all">
                  {pkg.packageReferenceId}
                </dd>
              </div>
            </dl>
          </div>
        ))}
      </div>
    </Section>
  );
}
