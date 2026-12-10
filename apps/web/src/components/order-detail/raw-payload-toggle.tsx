"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { NETWORK_ERROR } from "@/components/sku-costs-table";
import { Button } from "@/components/ui/button";

type RawState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "loaded"; payload: unknown; json: string }
  | { kind: "error"; message: string };

function JsonValue({
  name,
  value,
  depth,
  defaultOpen,
}: {
  name?: string;
  value: unknown;
  depth: number;
  defaultOpen: boolean;
}) {
  if (value === null || typeof value !== "object") {
    const tone =
      value === null
        ? "text-muted-foreground"
        : typeof value === "string"
          ? "text-status-success-fg"
          : typeof value === "number" || typeof value === "boolean"
            ? "text-status-info-fg"
            : "text-foreground";
    return (
      <div className="leading-relaxed">
        {name !== undefined ? <span className="text-primary">&quot;{name}&quot;: </span> : null}
        <span className={tone}>{JSON.stringify(value)}</span>
      </div>
    );
  }

  const isArray = Array.isArray(value);
  const entries = isArray
    ? value.map((item, idx) => [String(idx), item] as const)
    : Object.entries(value as Record<string, unknown>);
  const openBracket = isArray ? "[" : "{";
  const closeBracket = isArray ? "]" : "}";

  if (entries.length === 0) {
    return (
      <div className="leading-relaxed">
        {name !== undefined ? <span className="text-primary">&quot;{name}&quot;: </span> : null}
        <span className="text-muted-foreground">
          {openBracket}
          {closeBracket}
        </span>
      </div>
    );
  }

  return (
    <details open={defaultOpen || depth === 0} className="leading-relaxed">
      <summary className="cursor-pointer select-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none">
        {name !== undefined ? <span className="text-primary">&quot;{name}&quot;: </span> : null}
        <span className="text-muted-foreground">
          {openBracket} {entries.length} {isArray ? "items" : "keys"} {closeBracket}
        </span>
      </summary>
      <div className="ml-4 border-l border-border/60 pl-3">
        {entries.map(([key, child]) => (
          <JsonValue
            key={key}
            name={isArray ? undefined : key}
            value={child}
            depth={depth + 1}
            defaultOpen={defaultOpen}
          />
        ))}
      </div>
    </details>
  );
}

/** Fetches the raw JSON the first time the box opens, so it is not part of the page HTML. */
export function RawPayloadToggle({ orderId, label }: { orderId: string; label: string }) {
  const [state, setState] = useState<RawState>({ kind: "idle" });
  const [expandAll, setExpandAll] = useState(false);
  const [copied, setCopied] = useState(false);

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
      setState({
        kind: "loaded",
        payload: data.payload,
        json: JSON.stringify(data.payload, null, 2),
      });
    } catch {
      setState({ kind: "error", message: NETWORK_ERROR });
    }
  }

  async function copyJson(json: string) {
    try {
      await navigator.clipboard.writeText(json);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API unavailable.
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
        <div className="mt-2 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setExpandAll((prev) => !prev)}
            >
              {expandAll ? "Collapse nodes" : "Expand all nodes"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void copyJson(state.json)}
            >
              {copied ? (
                <>
                  <Check className="size-3.5 text-status-success-fg" aria-hidden="true" />
                  Copied JSON
                </>
              ) : (
                <>
                  <Copy className="size-3.5" aria-hidden="true" />
                  Copy JSON
                </>
              )}
            </Button>
          </div>
          <div
            key={expandAll ? "expanded" : "collapsed"}
            className="max-h-96 overflow-auto rounded-md border bg-muted p-3 font-mono text-caption"
          >
            <JsonValue value={state.payload} depth={0} defaultOpen={expandAll} />
          </div>
        </div>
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
