"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { postSkuCost, type SavedSkuCost } from "@/components/sku-costs-table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatDateTime, formatINR } from "@/lib/format";
import {
  formatGstRateInput,
  formatPaiseInput,
  parseGstRateInput,
  parseInrInput,
} from "@/lib/inr-input";
import { parseEffectiveDate } from "@/lib/sku-cost-csv";

type GstModeInput = "inclusive" | "exclusive";

export interface ItemCostFormValues {
  cogsInput: string;
  packingInput: string;
  gstRateInput: string;
  gstMode: GstModeInput | null;
}

function describeCost(cost: SavedSkuCost): string {
  const money = (minor: string | null) => (minor === null ? "Not set" : formatINR(minor));
  const gst =
    cost.gstRateBp === null || cost.gstMode === null
      ? "Not set"
      : `${formatGstRateInput(cost.gstRateBp)}% ${cost.gstMode}`;
  return `COGS ${money(cost.cogsMinor)}, packing ${money(cost.packagingMinor)}, GST ${gst}`;
}

/**
 * The toast after a dated save. Today's cost "is now" the saved values when the API returned
 * exactly what was sent; otherwise a later version is in force and today's cost is unchanged.
 */
export function backdatedSaveMessage(
  effectiveFrom: Date,
  sent: SavedSkuCost,
  current: SavedSkuCost,
): string {
  const same =
    sent.cogsMinor === current.cogsMinor &&
    sent.packagingMinor === current.packagingMinor &&
    sent.gstRateBp === current.gstRateBp &&
    sent.gstMode === current.gstMode;
  return `Saved from ${formatDateTime(effectiveFrom.toISOString())}: ${describeCost(sent)}. Today's cost ${
    same ? "is now" : "is unchanged"
  }: ${describeCost(current)}.`;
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
  onCancel,
}: {
  id: string;
  sku: string;
  sellerAccountId: string;
  saved: ItemCostFormValues;
  onCancel?: () => void;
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
    if (date?.ok && cogs.ok && packing.ok && gst.ok) {
      const { current } = result;
      // The form shows today's cost; a backdated version is reported in the toast instead.
      setDraft((d) => ({
        ...d,
        cogs: formatPaiseInput(current.cogsMinor === null ? null : BigInt(current.cogsMinor)),
        packing: formatPaiseInput(
          current.packagingMinor === null ? null : BigInt(current.packagingMinor),
        ),
        gstRate: formatGstRateInput(current.gstRateBp),
        gstMode: current.gstMode,
        effectiveFrom: "",
        saving: false,
      }));
      toast.success(
        backdatedSaveMessage(
          date.date,
          {
            cogsMinor: cogs.minor?.toString() ?? null,
            packagingMinor: packing.minor?.toString() ?? null,
            gstRateBp: gst.bp,
            gstMode: draft.gstMode,
          },
          current,
        ),
      );
    } else {
      setDraft((d) => ({ ...d, saving: false }));
      toast.success(`Saved costs for ${sku}`);
    }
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
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button type="button" className="h-touch md:h-8" disabled={draft.saving} onClick={save}>
          {draft.saving ? "Saving…" : `Save costs for ${sku}`}
        </Button>
        {onCancel ? (
          <Button
            type="button"
            variant="ghost"
            className="h-touch md:h-8"
            disabled={draft.saving}
            onClick={onCancel}
          >
            Cancel
          </Button>
        ) : null}
      </div>
    </div>
  );
}
