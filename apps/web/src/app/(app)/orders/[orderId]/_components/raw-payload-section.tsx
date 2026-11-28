import { RawPayloadToggle } from "./raw-payload-toggle";
import { formatStoredDateTime, NoRows, Section } from "./section";

export function RawPayloadSection({
  orderId,
  fetchedAt,
}: {
  orderId: string;
  fetchedAt: Date | null;
}) {
  return (
    <Section title="Raw SP-API payload" className="md:col-span-2 xl:col-span-4">
      {fetchedAt === null ? (
        <NoRows>No raw payload stored for this order.</NoRows>
      ) : (
        <RawPayloadToggle
          orderId={orderId}
          label={`Show raw JSON (saved ${formatStoredDateTime(fetchedAt)}, buyer data removed)`}
        />
      )}
    </Section>
  );
}
