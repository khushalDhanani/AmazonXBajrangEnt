import type { OrderDetail } from "@amazonxbaj/db";
import { StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { formatStoredAmount, formatText } from "@/lib/format";
import { Fields, formatStoredDateTime, NoRows, Section } from "./section";

/** Program values that replace the v0 IsPrime / IsBusinessOrder flags (Orders API migration guide). */
const PROGRAM_FLAGS = [
  { label: "Prime order", program: "PRIME" },
  { label: "Business order", program: "AMAZON_BUSINESS" },
] as const;

export function SummarySection({ order }: { order: OrderDetail }) {
  return (
    <Section title="Summary" className="md:col-span-2">
      <Fields
        entries={[
          ["Purchase date", formatStoredDateTime(order.createdTime)],
          ["Last updated", formatStoredDateTime(order.lastUpdatedTime)],
          ["Seller order ID", formatText(order.sellerOrderId)],
          ["Marketplace", formatText(order.marketplaceId)],
          [
            "Amazon status (as synced)",
            order.fulfillmentStatus ? (
              <StatusBadge kind="order" status={order.fulfillmentStatus} />
            ) : (
              formatText(null)
            ),
          ],
          ["Channel", formatText(order.fulfilledBy)],
          ["Service level", formatText(order.serviceLevel)],
          ["Ship by (latest)", formatStoredDateTime(order.shipByLatest)],
          ["Deliver by (latest)", formatStoredDateTime(order.deliverByLatest)],
          ["Order total", formatStoredAmount(order.grandTotalMinor, order.currency)],
          ["Last saved by sync", formatStoredDateTime(order.updatedAt)],
        ]}
      />
    </Section>
  );
}

export function ProgramsSection({ programs }: { programs: readonly string[] }) {
  return (
    <Section title="Programs and flags">
      <div className="space-y-2">
        <Fields
          entries={PROGRAM_FLAGS.map(({ label, program }) => [
            label,
            programs.includes(program) ? "Yes" : "No",
          ])}
        />
        {programs.length === 0 ? (
          <NoRows>No programs.</NoRows>
        ) : (
          <div className="flex flex-wrap gap-1">
            {programs.map((program) => (
              <Badge key={program} variant="outline">
                {program}
              </Badge>
            ))}
          </div>
        )}
      </div>
    </Section>
  );
}

export function BuyerSection() {
  return (
    <Section title="Buyer and shipping address">
      <NoRows>
        Not available: this dashboard never requests buyer or recipient data (includedData BUYER and
        RECIPIENT), so nothing is stored or shown.
      </NoRows>
    </Section>
  );
}
