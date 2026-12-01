"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/empty-state";
import { NETWORK_ERROR } from "@/components/sku-costs-table";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export interface ReturnToMarkRow {
  id: string;
  sellerAccountId: string;
  amazonOrderId: string;
  purchasedLabel: string;
  items: { sku: string; returnedLabel: string }[];
}

/** Saves one order-level mark through the order page's route; returns an error message or null. */
async function saveMark(
  row: ReturnToMarkRow,
  treatment: "recovered" | "lost",
): Promise<string | null> {
  let response: Response;
  try {
    response = await fetch("/api/order-cost-treatment", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sellerAccountId: row.sellerAccountId,
        amazonOrderId: row.amazonOrderId,
        treatment,
      }),
    });
  } catch {
    return NETWORK_ERROR;
  }
  if (response.ok) return null;
  const data = (await response.json().catch(() => null)) as { error?: string } | null;
  return data?.error ?? `Request failed (${response.status})`;
}

/** Returned orders waiting for a recovered/lost mark, marked several at a time. */
export function ReturnsToMarkTable({ rows }: { rows: ReturnToMarkRow[] }) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  if (rows.length === 0) {
    return (
      <EmptyState
        title="No returned orders are waiting for a mark"
        description="Returned orders appear here until you mark their COGS and packing recovered or lost."
      />
    );
  }

  const chosen = rows.filter((row) => selected.has(row.id));
  const allSelected = chosen.length === rows.length;

  async function markSelected(treatment: "recovered" | "lost") {
    setBusy(true);
    const failed: { row: ReturnToMarkRow; error: string }[] = [];
    // One at a time through the existing route; each save is an upsert, so a retry is safe.
    for (const row of chosen) {
      const error = await saveMark(row, treatment);
      if (error) failed.push({ row, error });
    }
    setBusy(false);
    setErrors(failed.map(({ row, error }) => `${row.amazonOrderId}: ${error}`));
    // Failed orders stay selected so they can be retried.
    setSelected(new Set(failed.map(({ row }) => row.id)));
    const saved = chosen.length - failed.length;
    if (saved > 0) {
      toast.success(`Marked ${saved} order(s) ${treatment}`);
      router.refresh();
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2.5">
        <Button
          type="button"
          className="h-touch md:h-8"
          disabled={busy || chosen.length === 0}
          onClick={() => markSelected("recovered")}
        >
          Mark {chosen.length} recovered
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-touch md:h-8"
          disabled={busy || chosen.length === 0}
          onClick={() => markSelected("lost")}
        >
          Mark {chosen.length} lost
        </Button>
        <p className="text-body text-muted-foreground">
          {rows.length} order(s) waiting. Recovered: COGS, packing and GST are not charged for the
          returned units. Lost: they are charged in full.
        </p>
      </div>
      {errors.length > 0 ? (
        <div
          role="alert"
          className="rounded-lg border border-status-danger-border bg-status-danger-bg p-3 text-body text-status-danger-fg"
        >
          <p className="font-medium">Not saved:</p>
          <ul className="list-disc pl-5">
            {errors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <section aria-label="Returned orders waiting for a mark">
        <Table containerClassName="overflow-auto rounded-xl border bg-card shadow-xs">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>
                <input
                  type="checkbox"
                  aria-label="Select all orders"
                  checked={allSelected}
                  onChange={(e) =>
                    setSelected(new Set(e.target.checked ? rows.map((row) => row.id) : []))
                  }
                />
              </TableHead>
              <TableHead>Order</TableHead>
              <TableHead>Purchased</TableHead>
              <TableHead>SKU</TableHead>
              <TableHead>Returned / ordered</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell>
                  <input
                    type="checkbox"
                    aria-label={`Select ${row.amazonOrderId}`}
                    checked={selected.has(row.id)}
                    onChange={(e) =>
                      setSelected((prev) => {
                        const next = new Set(prev);
                        if (e.target.checked) next.add(row.id);
                        else next.delete(row.id);
                        return next;
                      })
                    }
                  />
                </TableCell>
                <TableCell className="font-mono">
                  <Link href={`/orders/${row.id}`} className="underline-offset-2 hover:underline">
                    {row.amazonOrderId}
                  </Link>
                </TableCell>
                <TableCell>{row.purchasedLabel}</TableCell>
                <TableCell className="font-mono">
                  {row.items.map((item) => (
                    <span key={item.sku} className="block">
                      {item.sku}
                    </span>
                  ))}
                </TableCell>
                <TableCell>
                  {row.items.map((item) => (
                    <span key={item.sku} className="block">
                      {item.returnedLabel}
                    </span>
                  ))}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
    </div>
  );
}
