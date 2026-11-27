"use client";

import type { HealthResponse, HealthStatus } from "@amazonxbaj/shared";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

type IndicatorStatus = HealthStatus | "checking";

const PRESENTATION: Record<IndicatorStatus, { label: string; dotClass: string }> = {
  checking: { label: "Checking API", dotClass: "bg-status-neutral-fg" },
  ok: { label: "API ok", dotClass: "bg-status-success-fg" },
  down: { label: "API down", dotClass: "bg-status-danger-fg" },
};

/** Checks the existing /api/health endpoint once on mount and shows the result as text. */
export function ApiHealthIndicator() {
  const [status, setStatus] = useState<IndicatorStatus>("checking");

  useEffect(() => {
    let active = true;

    async function checkHealth(): Promise<void> {
      try {
        const response = await fetch("/api/health", { cache: "no-store" });
        if (!response.ok) {
          if (active) setStatus("down");
          return;
        }
        const data = (await response.json()) as Partial<HealthResponse>;
        if (active) {
          setStatus(data.status === "ok" ? "ok" : "down");
        }
      } catch {
        if (active) setStatus("down");
      }
    }

    void checkHealth();

    return () => {
      active = false;
    };
  }, []);

  const { label, dotClass } = PRESENTATION[status];

  return (
    <p role="status" className="flex items-center gap-2 text-caption text-muted-foreground">
      <span aria-hidden="true" className={cn("size-2 rounded-full", dotClass)} />
      {label}
    </p>
  );
}
