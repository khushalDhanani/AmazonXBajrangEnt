"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { NETWORK_ERROR } from "@/components/sku-costs-table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatText } from "@/lib/format";
import type { ItemReturnRow } from "./item-rows";

const SOURCE_LABELS: Record<ItemReturnRow["source"], string> = {
  report: "from the returns report",
  seller: "your count",
  order_mark: "all units, from the order-level mark",
  unknown: "not reported",
};

/**
 * The recovered/lost mark for one returned order item. When the returns reports give no count,
 * the seller enters how many units came back. Kept units are always charged; returned units are
 * charged only when marked lost.
 */
export function ItemReturnMark({
  state,
  sku,
  sellerAccountId,
  amazonOrderId,
}: {
  state: ItemReturnRow;
  sku: string;
  sellerAccountId: string;
  amazonOrderId: string;
}) {
  const router = useRouter();
  const [count, setCount] = useState(state.sellerCount === null ? "" : String(state.sellerCount));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const countId = `returned-${state.amazonOrderItemId.replace(/[^a-zA-Z0-9_-]/g, "_")}`;

  async function save(treatment: "recovered" | "lost" | null) {
    let returnedQuantity: number | null = null;
    if (treatment !== null && state.needsCount) {
      const parsed = Number(count.trim());
      if (count.trim() === "" || !Number.isInteger(parsed) || parsed < 0) {
        setError("Enter how many units came back (a whole number).");
        return;
      }
      if (state.ordered !== null && parsed > state.ordered) {
        setError(`At most ${state.ordered} units were ordered.`);
        return;
      }
      returnedQuantity = parsed;
    }
    setError(null);
    setSaving(true);
    let response: Response;
    try {
      response = await fetch("/api/order-cost-treatment", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sellerAccountId,
          amazonOrderId,
          amazonOrderItemId: state.amazonOrderItemId,
          treatment,
          returnedQuantity,
        }),
      });
    } catch {
      toast.error(NETWORK_ERROR);
      return;
    } finally {
      setSaving(false);
    }
    if (!response.ok) {
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      setError(data?.error ?? `Request failed (${response.status})`);
      return;
    }
    toast.success(`Saved the returned-cost mark for ${sku}`);
    router.refresh();
  }

  return (
    <div className="flex flex-wrap items-end gap-2">
      <p className="text-caption">
        Returned: <strong>{formatText(state.returned)}</strong> of {formatText(state.ordered)} (
        {SOURCE_LABELS[state.source]}).{" "}
        {state.treatment === null
          ? "Not marked."
          : state.treatment === "recovered"
            ? "Marked recovered: returned units are not charged."
            : "Marked lost: returned units are charged."}
        {state.hasItemMark ? "" : state.treatment === null ? "" : " (order-level mark)"}
      </p>
      {state.needsCount ? (
        <div className="grid gap-1">
          <label htmlFor={countId} className="text-caption font-medium">
            Units returned
          </label>
          <Input
            id={countId}
            inputMode="numeric"
            className="w-24"
            value={count}
            aria-label={`Units returned for ${sku}`}
            onChange={(e) => setCount(e.target.value)}
          />
        </div>
      ) : null}
      <Button
        type="button"
        variant={state.hasItemMark && state.treatment === "recovered" ? "default" : "outline"}
        className="h-touch md:h-8"
        disabled={saving}
        aria-pressed={state.hasItemMark && state.treatment === "recovered"}
        aria-label={`Mark ${sku} returned units recovered`}
        onClick={() => save("recovered")}
      >
        Recovered
      </Button>
      <Button
        type="button"
        variant={state.hasItemMark && state.treatment === "lost" ? "default" : "outline"}
        className="h-touch md:h-8"
        disabled={saving}
        aria-pressed={state.hasItemMark && state.treatment === "lost"}
        aria-label={`Mark ${sku} returned units lost`}
        onClick={() => save("lost")}
      >
        Lost
      </Button>
      {state.hasItemMark ? (
        <Button
          type="button"
          variant="ghost"
          className="h-touch md:h-8"
          disabled={saving}
          aria-label={`Clear the mark for ${sku}`}
          onClick={() => save(null)}
        >
          Clear
        </Button>
      ) : null}
      {error ? (
        <p role="alert" className="w-full text-caption text-status-danger-fg">
          {error}
        </p>
      ) : null}
    </div>
  );
}
