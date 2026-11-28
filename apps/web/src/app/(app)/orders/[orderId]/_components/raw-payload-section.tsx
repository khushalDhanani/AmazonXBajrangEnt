import type { OrderDetail } from "@amazonxbaj/db";
import { formatStoredDateTime, NoRows, Section } from "./section";

export function RawPayloadSection({ rawPayload }: { rawPayload: OrderDetail["rawPayload"] }) {
  return (
    <Section title="Raw SP-API payload" className="md:col-span-2 xl:col-span-4">
      {rawPayload === null ? (
        <NoRows>No raw payload stored for this order.</NoRows>
      ) : (
        <details className="group">
          <summary className="cursor-pointer rounded-sm font-medium text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            Show raw JSON (saved {formatStoredDateTime(rawPayload.fetchedAt)}, buyer data removed)
          </summary>
          <pre className="mt-2 max-h-96 overflow-auto rounded-md bg-muted p-3 font-mono text-caption">
            {JSON.stringify(rawPayload.payload, null, 2)}
          </pre>
        </details>
      )}
    </Section>
  );
}
