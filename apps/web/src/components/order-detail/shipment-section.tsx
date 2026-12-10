import type { OrderDetail } from "@amazonxbaj/db";
import { StatusBadge } from "@/components/status-badge";
import { formatText } from "@/lib/format";
import { formatStoredDateTime, Section } from "./section";

/** Packages and tracking rendered as clean, scannable shipment cards. */
export function ShipmentSection({ packages }: { packages: OrderDetail["packages"] }) {
  return (
    <Section title="Shipment">
      <div className="grid gap-3 sm:grid-cols-2">
        {packages.map((pkg) => (
          <div key={pkg.id} className="rounded-lg border bg-muted/20 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="text-caption text-muted-foreground">Package</div>
                <div className="font-mono text-caption font-medium text-foreground">
                  {pkg.packageReferenceId}
                </div>
              </div>
              {pkg.status ? <StatusBadge kind="package" status={pkg.status} /> : null}
            </div>

            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-t pt-2.5 text-caption">
              <div>
                <dt className="text-muted-foreground">Carrier</dt>
                <dd className="font-medium text-foreground">{formatText(pkg.carrier)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Tracking number</dt>
                <dd className="font-mono font-medium text-foreground">
                  {formatText(pkg.trackingNumber)}
                </dd>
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
              {pkg.detailedStatus ? (
                <div className="col-span-2">
                  <dt className="text-muted-foreground">Detailed status</dt>
                  <dd className="font-medium text-foreground">{formatText(pkg.detailedStatus)}</dd>
                </div>
              ) : null}
            </dl>
          </div>
        ))}
      </div>
    </Section>
  );
}
