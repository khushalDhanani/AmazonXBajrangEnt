"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { NETWORK_ERROR, postSkuCost } from "@/components/sku-costs-table";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatText } from "@/lib/format";
import { parseGstRateInput, parseInrInput } from "@/lib/inr-input";

type GstModeInput = "inclusive" | "exclusive";

/** One Orders API item (or a Finances-only product), compared with the Finances ProductContext. */
export interface OrderCostsPanelItem {
  key: string;
  /** False for a later item with the same SKU: costs are saved per SKU, so one form edits them. */
  editsCosts: boolean;
  orderSku: string | null;
  orderAsin: string | null;
  financeSku: string | null;
  financeAsin: string | null;
  issue: string | null;
  title: string | null;
  quantity: number | null;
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
  saving: boolean;
  error: string | null;
}

function SourceValue({
  label,
  value,
  flagged,
}: {
  label: string;
  value: string | null;
  flagged: boolean;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-caption text-muted-foreground">{label}</dt>
      <dd className={`font-mono break-words ${flagged ? "text-status-danger-fg" : ""}`}>
        {formatText(value)}
      </dd>
    </div>
  );
}

function ItemCosts({
  item,
  sellerAccountId,
}: {
  item: OrderCostsPanelItem;
  sellerAccountId: string;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>({
    cogs: item.cogsInput,
    packing: item.packingInput,
    gstRate: item.gstRateInput,
    gstMode: item.gstMode,
    saving: false,
    error: null,
  });
  const sku = item.orderSku;
  const id = item.key.replace(/[^a-zA-Z0-9_-]/g, "_");

  async function save() {
    if (sku === null) return;
    const cogs = parseInrInput(draft.cogs, "COGS");
    const packing = parseInrInput(draft.packing, "Packing");
    const gst = parseGstRateInput(draft.gstRate);
    const error = !cogs.ok ? cogs.error : !packing.ok ? packing.error : !gst.ok ? gst.error : null;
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
    });
    if (!result.ok) {
      setDraft((d) => ({ ...d, saving: false, error: result.error }));
      return;
    }
    setDraft((d) => ({ ...d, saving: false }));
    toast.success(`Saved costs for ${sku}`);
    router.refresh();
  }

  const flagged = item.issue !== null;
  return (
    <li
      className={`space-y-3 rounded-lg border p-3 ${flagged ? "border-status-danger-border bg-status-danger-bg" : ""}`}
    >
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
        <SourceValue label="SKU (Orders API)" value={item.orderSku} flagged={flagged} />
        <SourceValue label="SKU (Finances API)" value={item.financeSku} flagged={flagged} />
        <SourceValue label="ASIN (Orders API)" value={item.orderAsin} flagged={flagged} />
        <SourceValue label="ASIN (Finances API)" value={item.financeAsin} flagged={flagged} />
        <div className="col-span-2 min-w-0">
          <dt className="text-caption text-muted-foreground">Title</dt>
          <dd className="break-words">{formatText(item.title)}</dd>
        </div>
        <div>
          <dt className="text-caption text-muted-foreground">Qty ordered</dt>
          <dd>{formatText(item.quantity)}</dd>
        </div>
      </dl>
      {flagged ? (
        <p className="text-caption font-medium text-status-danger-fg">{item.issue}</p>
      ) : null}

      {sku === null ? (
        <p className="text-caption text-muted-foreground">
          No Orders API SKU, so costs cannot be entered for this item.
        </p>
      ) : !item.editsCosts ? (
        <p className="text-caption text-muted-foreground">
          Costs for {sku} are entered above: they are saved once per SKU.
        </p>
      ) : (
        <div className="space-y-2">
          {draft.cogs.trim() === "" ? (
            <p className="text-caption font-medium text-status-warning-fg">COGS not set</p>
          ) : null}
          <div className="grid grid-cols-2 gap-2">
            <div className="grid gap-1">
              <label htmlFor={`${id}-cogs`} className="text-caption font-medium">
                COGS per unit (₹)
              </label>
              <Input
                id={`${id}-cogs`}
                inputMode="decimal"
                value={draft.cogs}
                aria-label={`COGS for ${sku}`}
                onChange={(e) => setDraft((d) => ({ ...d, cogs: e.target.value }))}
              />
            </div>
            <div className="grid gap-1">
              <label htmlFor={`${id}-packing`} className="text-caption font-medium">
                Packing per unit (₹)
              </label>
              <Input
                id={`${id}-packing`}
                inputMode="decimal"
                value={draft.packing}
                aria-label={`Packing for ${sku}`}
                onChange={(e) => setDraft((d) => ({ ...d, packing: e.target.value }))}
              />
            </div>
            <div className="grid gap-1">
              <label htmlFor={`${id}-gst`} className="text-caption font-medium">
                GST %
              </label>
              <Input
                id={`${id}-gst`}
                inputMode="decimal"
                value={draft.gstRate}
                aria-label={`GST % for ${sku}`}
                onChange={(e) => setDraft((d) => ({ ...d, gstRate: e.target.value }))}
              />
            </div>
            <div className="grid gap-1">
              <label htmlFor={`${id}-mode`} className="text-caption font-medium">
                GST mode
              </label>
              <Select
                value={draft.gstMode ?? ""}
                onValueChange={(value) =>
                  setDraft((d) => ({ ...d, gstMode: value as GstModeInput }))
                }
              >
                <SelectTrigger
                  id={`${id}-mode`}
                  aria-label={`GST mode for ${sku}`}
                  className="w-full"
                >
                  <SelectValue placeholder="Not set" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="exclusive">Exclusive</SelectItem>
                  <SelectItem value="inclusive">Inclusive</SelectItem>
                </SelectContent>
              </Select>
            </div>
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
      )}
    </li>
  );
}

function ReturnTreatment({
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
      <p className="font-medium">Returned order: COGS and packing</p>
      <p className="text-caption text-muted-foreground">
        {treatment === null
          ? "Not marked. Profit is not calculated until you mark it."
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

/** Order items (Amazon data) beside the seller's own per-SKU inputs. */
export function OrderCostsPanel({
  sellerAccountId,
  amazonOrderId,
  items,
  isReturned,
  returnTreatment,
}: {
  sellerAccountId: string;
  amazonOrderId: string;
  items: OrderCostsPanelItem[];
  isReturned: boolean;
  returnTreatment: "recovered" | "lost" | null;
}) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="text-lead">Items and your costs</CardTitle>
        <CardDescription>
          SKU and ASIN from the Orders API and the Finances API ProductContext. Red means they
          disagree or one is missing. Costs are yours, saved per SKU.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-body">
        {items.length === 0 ? (
          <p className="text-muted-foreground">No items stored for this order.</p>
        ) : (
          <ul className="space-y-3">
            {items.map((item) => (
              <ItemCosts
                // Saved values changing elsewhere (another form, the SKU Costs page) reset the form.
                key={`${item.key}|${item.cogsInput}|${item.packingInput}|${item.gstRateInput}|${item.gstMode ?? ""}`}
                item={item}
                sellerAccountId={sellerAccountId}
              />
            ))}
          </ul>
        )}
        {isReturned ? (
          <ReturnTreatment
            sellerAccountId={sellerAccountId}
            amazonOrderId={amazonOrderId}
            treatment={returnTreatment}
          />
        ) : null}
      </CardContent>
    </Card>
  );
}
