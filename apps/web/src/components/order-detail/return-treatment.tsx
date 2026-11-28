"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { NETWORK_ERROR } from "@/components/sku-costs-table";
import { Button } from "@/components/ui/button";

/** The seller's recovered/lost mark for a returned order's COGS, packing and GST. */
export function ReturnTreatment({
  sellerAccountId,
  amazonOrderId,
  treatment,
}: {
  sellerAccountId: string;
  amazonOrderId: string;
  treatment: "recovered" | "lost" | null;
}) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);

  async function save(next: "recovered" | "lost" | null) {
    setSaving(true);
    let response: Response;
    try {
      response = await fetch("/api/order-cost-treatment", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sellerAccountId, amazonOrderId, treatment: next }),
      });
    } catch {
      toast.error(NETWORK_ERROR);
      return;
    } finally {
      setSaving(false);
    }
    if (!response.ok) {
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      toast.error(data?.error ?? `Request failed (${response.status})`);
      return;
    }
    toast.success("Saved returned-cost mark");
    router.refresh();
  }

  return (
    <div className="space-y-2 rounded-lg border p-3">
      <p className="font-medium">Returned order: COGS and packing (all items)</p>
      <p className="text-caption text-muted-foreground">
        {treatment === null
          ? "Not marked. Profit is not calculated until you mark it. A mark on an item above wins over this one."
          : treatment === "recovered"
            ? "Marked recovered: COGS, packing and GST are not charged."
            : "Marked lost: COGS, packing and GST are charged in full."}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant={treatment === "recovered" ? "default" : "outline"}
          className="h-touch md:h-8"
          disabled={saving}
          aria-pressed={treatment === "recovered"}
          onClick={() => save("recovered")}
        >
          Recovered
        </Button>
        <Button
          type="button"
          variant={treatment === "lost" ? "default" : "outline"}
          className="h-touch md:h-8"
          disabled={saving}
          aria-pressed={treatment === "lost"}
          onClick={() => save("lost")}
        >
          Lost
        </Button>
        {treatment !== null ? (
          <Button
            type="button"
            variant="ghost"
            className="h-touch md:h-8"
            disabled={saving}
            onClick={() => save(null)}
          >
            Clear mark
          </Button>
        ) : null}
      </div>
    </div>
  );
}
