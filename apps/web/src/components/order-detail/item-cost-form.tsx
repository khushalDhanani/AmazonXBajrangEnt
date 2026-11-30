"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { postSkuCost } from "@/components/sku-costs-table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { parseGstRateInput, parseInrInput } from "@/lib/inr-input";
import { parseEffectiveDate } from "@/lib/sku-cost-csv";

type GstModeInput = "inclusive" | "exclusive";

export interface ItemCostFormValues {
  cogsInput: string;
  packingInput: string;
  gstRateInput: string;
  gstMode: GstModeInput | null;
}

interface Draft {
  cogs: string;
  packing: string;
  gstRate: string;
  gstMode: GstModeInput | null;
  /** YYYY-MM-DD or "" (from now). */
  effectiveFrom: string;
  saving: boolean;
  error: string | null;
}

/**
 * The seller's per-SKU cost inputs. Render it with a key built from the saved values, so the
 * form re-initialises when they change elsewhere.
 */
export function ItemCostForm({
  id,
  sku,
  sellerAccountId,
  saved,
}: {
  id: string;
  sku: string;
  sellerAccountId: string;
  saved: ItemCostFormValues;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>({
    cogs: saved.cogsInput,
    packing: saved.packingInput,
    gstRate: saved.gstRateInput,
    gstMode: saved.gstMode,
    effectiveFrom: "",
    saving: false,
    error: null,
  });

  async function save() {
    const cogs = parseInrInput(draft.cogs, "COGS");
    const packing = parseInrInput(draft.packing, "Packing");
    const gst = parseGstRateInput(draft.gstRate);
    const date = draft.effectiveFrom ? parseEffectiveDate(draft.effectiveFrom) : null;
    const error = !cogs.ok
      ? cogs.error
      : !packing.ok
        ? packing.error
        : !gst.ok
          ? gst.error
          : date && !date.ok
            ? date.error
            : null;
    if (error) {
      setDraft((d) => ({ ...d, error }));
      return;
    }
    setDraft((d) => ({ ...d, saving: true, error: null }));
    const result = await postSkuCost({
      sellerAccountId,
      sku,
      cogs: draft.cogs.trim() || null,
      packaging: draft.packing.trim() || null,
      gstRate: draft.gstRate.trim() || null,
      gstMode: draft.gstMode,
      ...(draft.effectiveFrom ? { effectiveFrom: draft.effectiveFrom } : {}),
    });
    if (!result.ok) {
      setDraft((d) => ({ ...d, saving: false, error: result.error }));
      toast.error(result.error);
      return;
    }
    setDraft((d) => ({ ...d, saving: false }));
    toast.success(`Saved costs for ${sku}`);
    router.refresh();
  }

  const field = (key: "cogs" | "packing" | "gstRate", label: string, ariaLabel: string) => (
    <div className="grid gap-1">
      <label htmlFor={`${id}-${key}`} className="text-caption font-medium">
        {label}
      </label>
      <Input
        id={`${id}-${key}`}
        inputMode="decimal"
        value={draft[key]}
        aria-label={ariaLabel}
        onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
      />
    </div>
  );

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {field("cogs", "COGS per unit (₹)", `COGS for ${sku}`)}
        {field("packing", "Packing per unit (₹)", `Packing for ${sku}`)}
        {field("gstRate", "GST %", `GST % for ${sku}`)}
        <div className="grid gap-1">
          <label htmlFor={`${id}-mode`} className="text-caption font-medium">
            GST mode
          </label>
          <Select
            value={draft.gstMode ?? ""}
            onValueChange={(value) => setDraft((d) => ({ ...d, gstMode: value as GstModeInput }))}
          >
            <SelectTrigger id={`${id}-mode`} aria-label={`GST mode for ${sku}`} className="w-full">
              <SelectValue placeholder="Not set" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="exclusive">Exclusive</SelectItem>
              <SelectItem value="inclusive">Inclusive</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="grid max-w-60 gap-1">
        <label htmlFor={`${id}-effectiveFrom`} className="text-caption font-medium">
          Effective from (optional)
        </label>
        <Input
          id={`${id}-effectiveFrom`}
          type="date"
          value={draft.effectiveFrom}
          aria-label={`Effective from for ${sku}`}
          aria-describedby={`${id}-effectiveFrom-hint`}
          onChange={(e) => setDraft((d) => ({ ...d, effectiveFrom: e.target.value }))}
        />
        <p id={`${id}-effectiveFrom-hint`} className="text-caption text-muted-foreground">
          Blank: from now. A past date applies to orders bought from that day until the next saved
          price.
        </p>
      </div>
      {draft.error ? (
        <p role="alert" className="text-caption text-status-danger-fg">
          {draft.error}
        </p>
      ) : null}
      <Button type="button" className="h-touch md:h-8" disabled={draft.saving} onClick={save}>
        {draft.saving ? "Saving…" : `Save costs for ${sku}`}
      </Button>
    </div>
  );
}
