"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { formatDateTime, formatINR, NOT_AVAILABLE } from "@/lib/format";
import { formatGstRateInput, parseGstRateInput, parseInrInput } from "@/lib/inr-input";
import {
  fetchSkuCostHistory,
  postSkuCost,
  resolveCostVersionForDay,
  type GstModeInput,
  type SkuCostVersionItem,
} from "@/lib/sku-cost-api";
import { parseEffectiveDate } from "@/lib/sku-cost-csv";
import { getSkuStatusPresentation } from "@/lib/sku-cost-status";

export interface SkuCostRowView {
  sellerAccountId: string;
  sku: string;
  /** Null when Amazon returned no ASIN, or sources disagree (then a flag explains). */
  asin: string | null;
  /** Catalog Items API title; null when not available. */
  title: string | null;
  /** Why the title is not available. */
  titleReason: string | null;
  /** Listing status text; null when the SKU is not in the listing results. */
  listingStatus: string | null;
  /** Raw listing status codes (e.g. BUYABLE, DISCOVERABLE); null when unavailable. */
  listingStatuses: string[] | null;
  /** Product image URL when available; null otherwise. */
  imageUrl: string | null;
  sources: string[];
  flags: string[];
  cogsInput: string;
  packingInput: string;
  gstRateInput: string;
  gstMode: GstModeInput | null;
  updatedAtIso: string | null;
  updatedAtLabel: string | null;
}

const selectClass =
  "h-touch w-full rounded-lg border border-input bg-card px-2.5 text-body md:h-8 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

function formatCostSummary(version: {
  cogsMinor: string | null;
  packagingMinor: string | null;
  gstRateBp: number | null;
  gstMode: string | null;
}): string {
  const cogs = version.cogsMinor === null ? "Not set" : formatINR(version.cogsMinor);
  const packing = version.packagingMinor === null ? "Not set" : formatINR(version.packagingMinor);
  const gst =
    version.gstRateBp === null || !version.gstMode
      ? "Not set"
      : `${formatGstRateInput(version.gstRateBp)}% ${version.gstMode}`;
  return `COGS ${cogs} · Packing ${packing} · GST ${gst}`;
}

function SkuCostEditForm({ row, onClose }: { row: SkuCostRowView; onClose: () => void }) {
  const router = useRouter();
  const [cogs, setCogs] = useState(row.cogsInput);
  const [packing, setPacking] = useState(row.packingInput);
  const [gstRate, setGstRate] = useState(row.gstRateInput);
  const [gstMode, setGstMode] = useState<GstModeInput | "">(row.gstMode ?? "");
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [versions, setVersions] = useState<SkuCostVersionItem[]>([]);
  const [lookupDate, setLookupDate] = useState("");

  useEffect(() => {
    let cancelled = false;
    void fetchSkuCostHistory(row.sku, row.sellerAccountId).then((res) => {
      if (cancelled) return;
      setHistoryLoading(false);
      if (res.ok) {
        setVersions(res.versions);
        setHistoryError(null);
      } else {
        setHistoryError(res.error);
        setVersions([]);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [row.sku, row.sellerAccountId]);

  const isDirty =
    cogs !== row.cogsInput ||
    packing !== row.packingInput ||
    gstRate !== row.gstRateInput ||
    gstMode !== (row.gstMode ?? "") ||
    effectiveFrom !== "";

  const dateValidation = effectiveFrom.trim() ? parseEffectiveDate(effectiveFrom) : null;

  async function handleSave() {
    const parsedCogs = parseInrInput(cogs, "COGS");
    const parsedPacking = parseInrInput(packing, "Packing");
    const parsedGst = parseGstRateInput(gstRate);
    const parsedDate = effectiveFrom.trim() ? parseEffectiveDate(effectiveFrom) : null;

    const validationError = !parsedCogs.ok
      ? parsedCogs.error
      : !parsedPacking.ok
        ? parsedPacking.error
        : !parsedGst.ok
          ? parsedGst.error
          : parsedDate && !parsedDate.ok
            ? parsedDate.error
            : null;

    if (validationError) {
      setError(validationError);
      return;
    }

    setSaving(true);
    setError(null);
    const result = await postSkuCost({
      sellerAccountId: row.sellerAccountId,
      sku: row.sku,
      cogs: cogs.trim() || null,
      packaging: packing.trim() || null,
      gstRate: gstRate.trim() || null,
      gstMode: gstMode || null,
      ...(effectiveFrom.trim() ? { effectiveFrom: effectiveFrom.trim() } : {}),
    });

    if (!result.ok) {
      setSaving(false);
      setError(result.error);
      toast.error(result.error);
      return;
    }

    setSaving(false);
    toast.success(
      effectiveFrom.trim()
        ? `Saved costs for ${row.sku} effective from ${effectiveFrom.trim()}. Historical records before this date are unchanged.`
        : `Saved costs for ${row.sku}`,
    );
    router.refresh();
    onClose();
  }

  const statusPresentation = getSkuStatusPresentation(row);

  return (
    <>
      <SheetHeader className="border-b pb-4">
        <div className="flex flex-wrap items-center gap-2 pr-8">
          <SheetTitle>Edit SKU Costs</SheetTitle>
          <Badge variant={statusPresentation.tone}>{statusPresentation.label}</Badge>
          {isDirty ? <Badge variant="warning">Unsaved changes</Badge> : null}
        </div>
        <SheetDescription>
          COGS, packing, and GST are seller-maintained inputs used for order profitability.
        </SheetDescription>
      </SheetHeader>

      <div className="space-y-5 px-4 py-2">
        <section
          aria-label="Product information"
          className="space-y-2.5 rounded-xl border bg-muted/30 p-3"
        >
          <div className="flex items-start gap-3">
            {row.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={row.imageUrl}
                alt={row.title ?? row.sku}
                className="size-10 shrink-0 rounded-md object-cover"
              />
            ) : (
              <div
                aria-hidden="true"
                className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted text-body font-medium text-muted-foreground"
              >
                {(row.title ?? row.sku).trim().charAt(0).toUpperCase() || "—"}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <h3 className="text-caption font-semibold uppercase tracking-wide text-muted-foreground">
                Product information
              </h3>
              <p className="mt-0.5 font-medium break-words">
                {row.title ?? (
                  <span className="text-muted-foreground">
                    {NOT_AVAILABLE}
                    {row.titleReason ? ` (${row.titleReason})` : ""}
                  </span>
                )}
              </p>
            </div>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-body">
            <dt className="text-muted-foreground">SKU</dt>
            <dd className="font-mono text-caption font-semibold">{row.sku}</dd>
            <dt className="text-muted-foreground">ASIN</dt>
            <dd className="font-mono text-caption">{row.asin ?? NOT_AVAILABLE}</dd>
            <dt className="text-muted-foreground">Listing status</dt>
            <dd>{row.listingStatus ?? NOT_AVAILABLE}</dd>
          </dl>
        </section>

        <section aria-label="Cost configuration" className="space-y-3">
          <h3 className="text-caption font-semibold uppercase tracking-wide text-muted-foreground">
            Cost configuration
          </h3>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="grid gap-1">
              <label htmlFor="edit-cogs" className="text-caption font-medium">
                COGS per unit (₹)
              </label>
              <Input
                id="edit-cogs"
                aria-label={`COGS for ${row.sku}`}
                inputMode="decimal"
                value={cogs}
                onChange={(e) => {
                  setCogs(e.target.value);
                  setError(null);
                }}
                placeholder="Not set"
              />
            </div>

            <div className="grid gap-1">
              <label htmlFor="edit-packing" className="text-caption font-medium">
                Packing cost per unit (₹)
              </label>
              <Input
                id="edit-packing"
                aria-label={`Packing for ${row.sku}`}
                inputMode="decimal"
                value={packing}
                onChange={(e) => {
                  setPacking(e.target.value);
                  setError(null);
                }}
                placeholder="Not set"
              />
            </div>

            <div className="grid gap-1">
              <label htmlFor="edit-gstRate" className="text-caption font-medium">
                GST percentage (%)
              </label>
              <Input
                id="edit-gstRate"
                aria-label={`GST % for ${row.sku}`}
                inputMode="decimal"
                value={gstRate}
                onChange={(e) => {
                  setGstRate(e.target.value);
                  setError(null);
                }}
                placeholder="Not set"
              />
            </div>

            <div className="grid gap-1">
              <label htmlFor="edit-gstMode" className="text-caption font-medium">
                GST mode
              </label>
              <select
                id="edit-gstMode"
                aria-label={`GST mode for ${row.sku}`}
                value={gstMode}
                onChange={(e) => {
                  setGstMode(e.target.value as GstModeInput | "");
                  setError(null);
                }}
                className={selectClass}
              >
                <option value="">Not set</option>
                <option value="exclusive">Exclusive (GST added on top)</option>
                <option value="inclusive">Inclusive (GST included in cost)</option>
              </select>
            </div>
          </div>

          <div className="grid gap-1.5">
            <label htmlFor="edit-effectiveFrom" className="text-caption font-medium">
              Effective-from date (optional)
            </label>
            <Input
              id="edit-effectiveFrom"
              aria-label={`Effective from for ${row.sku}`}
              type="date"
              value={effectiveFrom}
              onChange={(e) => {
                setEffectiveFrom(e.target.value);
                setError(null);
              }}
            />
            <p className="text-caption text-muted-foreground">
              {dateValidation && !dateValidation.ok ? (
                <span className="text-status-danger-fg">{dateValidation.error}</span>
              ) : effectiveFrom.trim() ? (
                `Applies to orders purchased from ${effectiveFrom.trim()} (Asia/Kolkata) until the next saved version. Earlier history is preserved; today's active cost only changes if no newer version exists.`
              ) : (
                "Blank applies from now. Historical orders keep the cost version that was in force on their purchase date."
              )}
            </p>
          </div>

          {error ? (
            <p
              role="alert"
              className="rounded-lg border border-status-danger-border bg-status-danger-bg px-3 py-2 text-caption text-status-danger-fg"
            >
              {error}
            </p>
          ) : null}
        </section>

        <Separator />

        <section aria-label="Cost history" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-caption font-semibold uppercase tracking-wide text-muted-foreground">
                Cost history
              </h3>
              <p className="font-mono text-caption text-muted-foreground">SKU: {row.sku}</p>
            </div>
            {versions.length > 0 ? (
              <div className="flex items-center gap-2">
                <label htmlFor="history-order-date" className="text-caption text-muted-foreground">
                  Order date lookup
                </label>
                <Input
                  id="history-order-date"
                  type="date"
                  value={lookupDate}
                  onChange={(e) => setLookupDate(e.target.value)}
                  className="h-8 w-36"
                />
              </div>
            ) : null}
          </div>
          {historyLoading ? (
            <p className="text-caption text-muted-foreground">Loading cost history…</p>
          ) : historyError ? (
            <p role="alert" className="text-caption text-status-danger-fg">
              {historyError}
            </p>
          ) : versions.length === 0 ? (
            <p className="text-caption text-muted-foreground">No cost history saved yet.</p>
          ) : (
            (() => {
              const matchedVersion = lookupDate
                ? resolveCostVersionForDay(versions, lookupDate)
                : null;
              return (
                <ul className="space-y-2">
                  {versions.map((version, index) => {
                    const previous = versions[index + 1];
                    const nextNewer = index > 0 ? versions[index - 1] : null;
                    const isMatched = matchedVersion?.id === version.id;
                    return (
                      <li
                        key={version.id}
                        className={`space-y-2 rounded-lg border p-3 text-caption ${
                          isMatched ? "border-primary bg-primary/5" : "bg-card"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold">
                              Effective from: {formatDateTime(version.effectiveFrom)}
                            </span>
                            {isMatched ? (
                              <Badge variant="info">Applies on {lookupDate}</Badge>
                            ) : null}
                          </div>
                          <span className="text-muted-foreground">
                            Saved {formatDateTime(version.createdAt)}
                          </span>
                        </div>
                        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-4">
                          <div>
                            <dt className="text-muted-foreground">COGS</dt>
                            <dd className="font-mono font-medium">
                              {version.cogsMinor === null
                                ? "Not set"
                                : formatINR(version.cogsMinor)}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-muted-foreground">Packing</dt>
                            <dd className="font-mono font-medium">
                              {version.packagingMinor === null
                                ? "Not set"
                                : formatINR(version.packagingMinor)}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-muted-foreground">GST %</dt>
                            <dd className="font-mono font-medium">
                              {version.gstRateBp === null
                                ? "Not set"
                                : `${formatGstRateInput(version.gstRateBp)}%`}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-muted-foreground">GST mode</dt>
                            <dd className="font-medium capitalize">
                              {version.gstMode ?? "Not set"}
                            </dd>
                          </div>
                        </dl>
                        <p className="text-muted-foreground">
                          {nextNewer
                            ? `Applied to orders purchased before ${formatDateTime(nextNewer.effectiveFrom)}.`
                            : "Currently active for orders purchased from this date onward."}
                          {!previous
                            ? " (First saved version; also applies to earlier orders.)"
                            : ""}
                        </p>
                        {previous ? (
                          <p className="text-muted-foreground">
                            Previous: {formatCostSummary(previous)}
                          </p>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              );
            })()
          )}
        </section>
      </div>

      <SheetFooter className="border-t pt-4 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button type="button" onClick={() => void handleSave()} disabled={saving || !isDirty}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </SheetFooter>
    </>
  );
}

export function SkuCostEditSheet({
  row,
  onClose,
}: {
  row: SkuCostRowView | null;
  onClose: () => void;
}) {
  return (
    <Sheet open={row !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
        {row ? (
          <SkuCostEditForm
            key={`${row.sellerAccountId}\0${row.sku}\0${row.updatedAtLabel ?? "none"}`}
            row={row}
            onClose={onClose}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
