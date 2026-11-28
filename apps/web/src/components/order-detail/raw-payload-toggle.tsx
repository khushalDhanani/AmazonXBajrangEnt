"use client";

import { useState } from "react";
import { NETWORK_ERROR } from "@/components/sku-costs-table";

type RawState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "loaded"; json: string }
  | { kind: "error"; message: string };

/** Fetches the raw JSON the first time the box opens, so it is not part of the page HTML. */
export function RawPayloadToggle({ orderId, label }: { orderId: string; label: string }) {
  const [state, setState] = useState<RawState>({ kind: "idle" });

  async function load() {
    setState({ kind: "loading" });
    try {
      const response = await fetch(`/api/orders/${orderId}/raw-payload`, { cache: "no-store" });
      const data = (await response.json().catch(() => null)) as {
        payload?: unknown;
        error?: string;
      } | null;
      if (!response.ok || !data || !("payload" in data)) {
        setState({
          kind: "error",
          message: data?.error ?? `Request failed (${response.status})`,
        });
        return;
      }
      setState({ kind: "loaded", json: JSON.stringify(data.payload, null, 2) });
    } catch {
      setState({ kind: "error", message: NETWORK_ERROR });
    }
  }

  return (
    <details
      className="group"
      onToggle={(event) => {
        if (event.currentTarget.open && (state.kind === "idle" || state.kind === "error")) {
          void load();
        }
      }}
    >
      <summary className="cursor-pointer rounded-sm font-medium text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        {label}
      </summary>
      {state.kind === "loaded" ? (
        <pre className="mt-2 max-h-96 overflow-auto rounded-md bg-muted p-3 font-mono text-caption">
          {state.json}
        </pre>
      ) : state.kind === "error" ? (
        <p role="alert" className="mt-2 text-caption text-status-danger-fg">
          {state.message}
        </p>
      ) : (
        <p role="status" className="mt-2 text-caption text-muted-foreground">
          Loading raw JSON…
        </p>
      )}
    </details>
  );
}
