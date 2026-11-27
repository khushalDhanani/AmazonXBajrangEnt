"use client";

import type { HealthResponse, HealthStatus } from "@amazonxbaj/shared";
import Link from "next/link";
import { useEffect, useState } from "react";

export default function HomePage() {
  const [status, setStatus] = useState<HealthStatus | "checking">("checking");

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

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-zinc-50 p-6 text-zinc-900">
      <div className="rounded-lg border border-zinc-200 bg-white px-8 py-6 shadow-sm">
        <h1 className="text-xl font-semibold tracking-tight">Amazon India Seller Dashboard</h1>
        <p className="mt-3 font-mono text-sm">
          {status === "checking" ? "API: checking..." : `API: ${status}`}
        </p>
        <Link href="/orders" className="mt-4 inline-block text-sm text-blue-700 hover:underline">
          View orders →
        </Link>
      </div>
    </main>
  );
}
