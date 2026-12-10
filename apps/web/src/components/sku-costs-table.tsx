"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { NOT_AVAILABLE } from "@/lib/format";
import { parseGstRateInput, parseInrInput } from "@/lib/inr-input";
import {
  parseSkuCostCsv,
  SKU_COST_CSV_COLUMNS,
  validateBulkRow,
  type BulkSkuCostRow,
} from "@/lib/sku-cost-csv";
import {
  computeSkuOverviewCounts,
  getSkuStatusPresentation,
  matchesSkuOverviewFilter,
  type SkuOverviewFilter,
} from "@/lib/sku-cost-status";
import { cn } from "@/lib/utils";

type GstModeInput = "inclusive" | "exclusive";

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
  sources: string[];
  flags: string[];
  cogsInput: string;
  packingInput: string;
  gstRateInput: string;
  gstMode: GstModeInput | null;
  updatedAtLabel: string | null;
}

interface RowDraft {
  cogs: string;
  packing: string;
  gstRate: string;
  gstMode: GstModeInput | "";
  saving: boolean;
  error: string | null;
}

const selectClass =
  "h-touch rounded-lg border border-input bg-card px-2.5 text-body md:h-8 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

/** Shown when fetch rejects (offline, server down) so the form never stays on "Saving…". */
export const NETWORK_ERROR = "Could not reach the server. Check your connection and try again.";

/** Today's cost for a SKU as the save API returns it (paise as strings). */
export interface SavedSkuCost {
  cogsMinor: string | null;
  packagingMinor: string | null;
  gstRateBp: number | null;
  gstMode: GstModeInput | null;
}

export async function postSkuCost(payload: {
  sellerAccountId?: string;
  sku: string;
  cogs: string | null;
  packaging: string | null;
  gstRate?: string | null;
  gstMode?: GstModeInput | null;
  /** YYYY-MM-DD; absent = from now. */
  effectiveFrom?: string;
}): Promise<{ ok: true; current: SavedSkuCost } | { ok: false; error: string }> {
  let response: Response;
  try {
    response = await fetch("/api/sku-costs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }
  const data = (await response.json().catch(() => null)) as
    ({ error?: string } & Partial<SavedSkuCost>) | null;
  if (!response.ok) {
    return { ok: false, error: data?.error ?? `Request failed (${response.status})` };
  }
  return {
    ok: true,
    current: {
      cogsMinor: data?.cogsMinor ?? null,
      packagingMinor: data?.packagingMinor ?? null,
      gstRateBp: data?.gstRateBp ?? null,
      gstMode: data?.gstMode ?? null,
    },
  };
}

async function postBulk(
  sellerAccountId: string,
  rows: BulkSkuCostRow[],
): Promise<{ ok: true; saved: number } | { ok: false; errors: string[] }> {
  let response: Response;
  try {
    response = await fetch("/api/sku-costs/bulk", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sellerAccountId, rows }),
    });
  } catch {
    return { ok: false, errors: [NETWORK_ERROR] };
  }
  const data = (await response.json().catch(() => null)) as {
    saved?: number;
    error?: string;
    errors?: string[];
  } | null;
  if (!response.ok) {
    return {
      ok: false,
      errors: [data?.error ?? `Request failed (${response.status})`, ...(data?.errors ?? [])],
    };
  }
  return { ok: true, saved: data?.saved ?? rows.length };
}

const PAGE_SIZE_OPTIONS = [25, 50, 100] as const;

export function SkuCostsTable({
  rows,
  initialFilter = "all",
  initialQuery = "",
  initialPage = 1,
  initialPageSize = 50,
}: {
  rows: SkuCostRowView[];
  initialFilter?: SkuOverviewFilter;
  initialQuery?: string;
  initialPage?: number;
  initialPageSize?: number;
}) {
  const router = useRouter();
  // Only the fields typed into each row; untouched fields always show the server values.
  const [drafts, setDrafts] = useState<Record<string, Partial<RowDraft>>>({});
  const [query, setQuery] = useState(initialQuery);
  const [filter, setFilter] = useState<SkuOverviewFilter>(initialFilter);
  const [page, setPage] = useState(initialPage);
  const [pageSize, setPageSize] = useState(
    PAGE_SIZE_OPTIONS.includes(initialPageSize as (typeof PAGE_SIZE_OPTIONS)[number])
      ? initialPageSize
      : 50,
  );
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState({
    cogs: "",
    packing: "",
    gstRate: "",
    gstMode: "",
    effectiveFrom: "",
  });
  const [bulkErrors, setBulkErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const keyFor = (row: SkuCostRowView) => `${row.sellerAccountId}\0${row.sku}`;
  const accountIds = [...new Set(rows.map((r) => r.sellerAccountId))];

  const counts = useMemo(() => computeSkuOverviewCounts(rows), [rows]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(
      (row) =>
        matchesSkuOverviewFilter(row, filter) &&
        (!q || [row.sku, row.asin ?? "", row.title ?? ""].some((v) => v.toLowerCase().includes(q))),
    );
  }, [rows, query, filter]);

  const totalPages = Math.max(1, Math.ceil(visible.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const startIndex = (safePage - 1) * pageSize;
  const paginated = useMemo(
    () => visible.slice(startIndex, startIndex + pageSize),
    [visible, startIndex, pageSize],
  );

  useEffect(() => {
    const params = new URLSearchParams();
    if (filter !== "all") params.set("filter", filter);
    const trimmed = query.trim();
    if (trimmed) params.set("q", trimmed);
    if (safePage > 1) params.set("page", String(safePage));
    if (pageSize !== 50) params.set("size", String(pageSize));
    const qs = params.toString();
    const nextUrl = qs ? `/sku-costs?${qs}` : "/sku-costs";
    window.history.replaceState(null, "", nextUrl);
  }, [filter, query, safePage, pageSize]);

  function applyFilter(next: SkuOverviewFilter) {
    setFilter(next);
    setPage(1);
  }

  function getDraft(row: SkuCostRowView): RowDraft {
    return {
      cogs: row.cogsInput,
      packing: row.packingInput,
      gstRate: row.gstRateInput,
      gstMode: row.gstMode ?? "",
      saving: false,
      error: null,
      ...drafts[keyFor(row)],
    };
  }

  function patchDraft(row: SkuCostRowView, patch: Partial<RowDraft>) {
    setDrafts((prev) => ({ ...prev, [keyFor(row)]: { ...prev[keyFor(row)], ...patch } }));
  }

  async function saveRow(row: SkuCostRowView) {
    const draft = getDraft(row);
    const cogs = parseInrInput(draft.cogs, "COGS");
    const packing = parseInrInput(draft.packing, "Packing");
    const gst = parseGstRateInput(draft.gstRate);
    const error = !cogs.ok ? cogs.error : !packing.ok ? packing.error : !gst.ok ? gst.error : null;
    if (error) {
      patchDraft(row, { error });
      return;
    }
    patchDraft(row, { saving: true, error: null });
    const result = await postSkuCost({
      sellerAccountId: row.sellerAccountId,
      sku: row.sku,
      cogs: draft.cogs.trim() || null,
      packaging: draft.packing.trim() || null,
      gstRate: draft.gstRate.trim() || null,
      gstMode: draft.gstMode || null,
    });
    if (!result.ok) {
      patchDraft(row, { saving: false, error: result.error });
      return;
    }
    // Saved: drop the draft so the row shows the server values, including later bulk saves.
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[keyFor(row)];
      return next;
    });
    toast.success(`Saved costs for ${row.sku}`);
    router.refresh();
  }

  async function saveBulkRows(rowsByAccount: Map<string, BulkSkuCostRow[]>): Promise<boolean> {
    setBusy(true);
    const errors: string[] = [];
    let saved = 0;
    for (const [accountId, accountRows] of rowsByAccount) {
      const result = await postBulk(accountId, accountRows);
      if (result.ok) saved += result.saved;
      else errors.push(...result.errors);
    }
    setBusy(false);
    setBulkErrors(errors);
    if (saved > 0) {
      const dated = [...rowsByAccount.values()].some((rows) => rows.some((r) => r.effectiveFrom));
      toast.success(
        `Saved inputs for ${saved} SKU(s).${
          dated
            ? " Rows with an effective date change today's cost only where no later price exists."
            : ""
        }`,
      );
      router.refresh();
    }
    return errors.length === 0;
  }

  async function applyBulk() {
    const targets = rows.filter((row) => selected.has(keyFor(row)));
    const byAccount = new Map<string, BulkSkuCostRow[]>();
    const errors: string[] = [];
    for (const row of targets) {
      const result = validateBulkRow({ sku: row.sku, ...bulk });
      if (!result.ok) {
        errors.push(`${row.sku}: ${result.error}`);
        continue;
      }
      byAccount.set(row.sellerAccountId, [
        ...(byAccount.get(row.sellerAccountId) ?? []),
        result.row,
      ]);
    }
    if (errors.length > 0) {
      setBulkErrors(errors);
      return;
    }
    if (await saveBulkRows(byAccount)) {
      setSelected(new Set());
      setBulk({ cogs: "", packing: "", gstRate: "", gstMode: "", effectiveFrom: "" });
    }
  }

  async function importCsv(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const parsed = parseSkuCostCsv(await file.text());
    if (!parsed.ok) {
      setBulkErrors(parsed.errors);
      return;
    }
    const accountId = accountIds[0];
    if (accountIds.length !== 1 || !accountId) {
      setBulkErrors(["CSV import needs exactly one seller account"]);
      return;
    }
    await saveBulkRows(new Map([[accountId, parsed.rows]]));
  }

  const allVisibleSelected =
    paginated.length > 0 && paginated.every((r) => selected.has(keyFor(r)));

  if (rows.length === 0) {
    return (
      <EmptyState
        title="No SKUs synced yet"
        description="SKUs appear here after the worker syncs listings, orders or finances."
      />
    );
  }

  const overviewCards: {
    id: SkuOverviewFilter;
    label: string;
    count: number;
    description: string;
  }[] = [
    {
      id: "all",
      label: "Total SKUs",
      count: counts.total,
      description: "All discovered & costed SKUs",
    },
    {
      id: "complete",
      label: "Fully configured SKUs",
      count: counts.complete,
      description: "COGS, packing & GST set",
    },
    {
      id: "missing_cogs",
      label: "Missing COGS",
      count: counts.missingCogs,
      description: "Only COGS unset",
    },
    {
      id: "missing_packing",
      label: "Missing packing costs",
      count: counts.missingPacking,
      description: "Only packing unset",
    },
    {
      id: "incomplete",
      label: "Incomplete configurations",
      count: counts.incomplete,
      description: "Missing GST, multiple fields, or invalid",
    },
  ];

  return (
    <div className="space-y-4">
      <section aria-label="SKU cost overview" className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {overviewCards.map((card) => {
          const isActive = filter === card.id;
          return (
            <button
              key={card.id}
              type="button"
              aria-pressed={isActive}
              onClick={() => applyFilter(card.id !== "all" && isActive ? "all" : card.id)}
              className="group/stat block rounded-xl text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <Card
                size="sm"
                className={cn(
                  "h-full transition-colors",
                  isActive
                    ? "border-primary bg-primary/5 ring-2 ring-primary/20"
                    : "group-hover/stat:border-muted-foreground/40",
                )}
              >
                <CardContent>
                  <span className="text-body font-medium text-muted-foreground">{card.label}</span>
                  <p className="mt-2 text-heading font-bold">{card.count}</p>
                  <p className="mt-1 text-caption text-muted-foreground">{card.description}</p>
                </CardContent>
              </Card>
            </button>
          );
        })}
      </section>

      <Card size="sm">
        <CardHeader>
          <CardTitle className="text-lead">Bulk edit and CSV import</CardTitle>
          <CardDescription>
            Blank fields are left unchanged. CSV header: {SKU_COST_CSV_COLUMNS.join(",")} (sku
            required; amounts in ₹ per unit; gst_mode inclusive or exclusive). Nothing is saved if
            any row is invalid or names a SKU Amazon never returned.{" "}
            <span id="effective-from-hint">
              Effective from (effective_from, YYYY-MM-DD) is optional: blank means from now; a past
              date applies to orders bought from that day until the next saved price.
            </span>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-end gap-2.5">
            {(
              [
                ["cogs", "COGS (₹)"],
                ["packing", "Packing (₹)"],
                ["gstRate", "GST %"],
              ] as const
            ).map(([field, label]) => (
              <div key={field} className="grid w-32 gap-1">
                <label htmlFor={`bulk-${field}`} className="text-caption font-medium">
                  {label}
                </label>
                <Input
                  id={`bulk-${field}`}
                  inputMode="decimal"
                  value={bulk[field]}
                  onChange={(e) => setBulk((b) => ({ ...b, [field]: e.target.value }))}
                  placeholder="Unchanged"
                  className="h-touch md:h-8"
                />
              </div>
            ))}
            <div className="grid gap-1">
              <label htmlFor="bulk-gstMode" className="text-caption font-medium">
                GST mode
              </label>
              <select
                id="bulk-gstMode"
                value={bulk.gstMode}
                onChange={(e) => setBulk((b) => ({ ...b, gstMode: e.target.value }))}
                className={selectClass}
              >
                <option value="">Unchanged</option>
                <option value="exclusive">Exclusive</option>
                <option value="inclusive">Inclusive</option>
              </select>
            </div>
            <div className="grid gap-1">
              <label htmlFor="bulk-effectiveFrom" className="text-caption font-medium">
                Effective from
              </label>
              <Input
                id="bulk-effectiveFrom"
                type="date"
                value={bulk.effectiveFrom}
                onChange={(e) => setBulk((b) => ({ ...b, effectiveFrom: e.target.value }))}
                aria-describedby="effective-from-hint"
                className="h-touch md:h-8"
              />
            </div>
            <Button
              type="button"
              className="h-touch md:h-8"
              disabled={busy || selected.size === 0}
              onClick={() => void applyBulk()}
            >
              Apply to {selected.size} selected
            </Button>
            <div className="grid gap-1">
              <label htmlFor="sku-cost-csv" className="text-caption font-medium">
                Import CSV
              </label>
              <Input
                id="sku-cost-csv"
                type="file"
                accept=".csv,text/csv"
                disabled={busy}
                onChange={(e) => void importCsv(e)}
                className="h-touch md:h-8"
              />
            </div>
          </div>
          {bulkErrors.length > 0 ? (
            <ul role="alert" className="space-y-0.5 text-caption text-status-danger-fg">
              {bulkErrors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          ) : null}
        </CardContent>
      </Card>

      <div
        role="search"
        aria-label="Filter SKUs"
        className="flex flex-wrap items-end gap-2.5 rounded-xl border bg-card p-3 shadow-xs"
      >
        <div className="grid min-w-56 flex-1 gap-1">
          <label htmlFor="sku-search" className="text-caption font-medium">
            Search
          </label>
          <Input
            id="sku-search"
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder="SKU, ASIN or title"
            className="h-touch md:h-8"
          />
        </div>
        <div className="grid gap-1">
          <label htmlFor="sku-filter" className="text-caption font-medium">
            Show
          </label>
          <select
            id="sku-filter"
            value={filter}
            onChange={(e) => applyFilter(e.target.value as SkuOverviewFilter)}
            className={selectClass}
          >
            <option value="all">All SKUs</option>
            <option value="complete">Complete</option>
            <option value="missing_cogs">Missing COGS</option>
            <option value="missing_packing">Missing packing</option>
            <option value="incomplete">Incomplete configurations</option>
            <option value="not_set">Cost not set</option>
          </select>
        </div>
        <p className="text-body text-muted-foreground">
          {visible.length} of {rows.length} SKUs
        </p>
      </div>

      <section aria-label="SKU costs">
        <Table containerClassName="max-h-table-viewport min-h-48 overflow-auto rounded-xl border bg-card shadow-xs">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="sticky top-0 z-10 bg-card">
                <input
                  type="checkbox"
                  aria-label="Select all shown SKUs"
                  checked={allVisibleSelected}
                  onChange={(e) =>
                    setSelected((prev) => {
                      const next = new Set(prev);
                      for (const row of paginated) {
                        if (e.target.checked) next.add(keyFor(row));
                        else next.delete(keyFor(row));
                      }
                      return next;
                    })
                  }
                />
              </TableHead>
              <TableHead className="sticky top-0 z-10 bg-card">SKU</TableHead>
              <TableHead className="sticky top-0 z-10 bg-card">Status</TableHead>
              <TableHead className="sticky top-0 z-10 bg-card">ASIN</TableHead>
              <TableHead className="sticky top-0 z-10 bg-card">Title (Catalog)</TableHead>
              <TableHead className="sticky top-0 z-10 bg-card">Listing status</TableHead>
              <TableHead className="sticky top-0 z-10 bg-card">COGS (₹)</TableHead>
              <TableHead className="sticky top-0 z-10 bg-card">Packing (₹)</TableHead>
              <TableHead className="sticky top-0 z-10 bg-card">GST %</TableHead>
              <TableHead className="sticky top-0 z-10 bg-card">GST mode</TableHead>
              <TableHead className="sticky top-0 z-10 bg-card text-right">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {paginated.map((row) => {
              const key = keyFor(row);
              const draft = getDraft(row);
              const statusPresentation = getSkuStatusPresentation(row);
              return (
                <TableRow key={key}>
                  <TableCell>
                    <input
                      type="checkbox"
                      aria-label={`Select ${row.sku}`}
                      checked={selected.has(key)}
                      onChange={(e) =>
                        setSelected((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(key);
                          else next.delete(key);
                          return next;
                        })
                      }
                    />
                  </TableCell>
                  <TableCell className="font-mono text-caption font-semibold">
                    {row.sku}
                    <span className="block font-sans font-normal text-muted-foreground">
                      {row.sources.join(" · ")}
                    </span>
                    {row.flags.map((flag) => (
                      <span key={flag} className="block font-sans text-status-danger-fg">
                        {flag}
                      </span>
                    ))}
                  </TableCell>
                  <TableCell>
                    <Badge variant={statusPresentation.tone}>{statusPresentation.label}</Badge>
                  </TableCell>
                  {/* Amazon values that were not returned show "Not available", never a default. */}
                  <TableCell className="font-mono text-caption">
                    {row.asin ?? NOT_AVAILABLE}
                  </TableCell>
                  <TableCell className="max-w-72 truncate" title={row.title ?? undefined}>
                    {row.title ?? (
                      <>
                        {NOT_AVAILABLE}
                        {row.titleReason ? (
                          <span className="block text-caption text-muted-foreground">
                            {row.titleReason}
                          </span>
                        ) : null}
                      </>
                    )}
                  </TableCell>
                  <TableCell>{row.listingStatus ?? NOT_AVAILABLE}</TableCell>
                  {(
                    [
                      ["cogs", "COGS"],
                      ["packing", "Packing"],
                      ["gstRate", "GST %"],
                    ] as const
                  ).map(([field, label]) => (
                    <TableCell key={field} className="min-w-28">
                      <Input
                        aria-label={`${label} for ${row.sku}`}
                        inputMode="decimal"
                        value={draft[field]}
                        onChange={(e) => patchDraft(row, { [field]: e.target.value, error: null })}
                        placeholder="Not set"
                        className="h-touch w-24 md:h-8"
                      />
                    </TableCell>
                  ))}
                  <TableCell>
                    <select
                      aria-label={`GST mode for ${row.sku}`}
                      value={draft.gstMode}
                      onChange={(e) =>
                        patchDraft(row, { gstMode: e.target.value as GstModeInput | "" })
                      }
                      className={selectClass}
                    >
                      <option value="">Not set</option>
                      <option value="exclusive">Exclusive</option>
                      <option value="inclusive">Inclusive</option>
                    </select>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={draft.saving}
                      onClick={() => void saveRow(row)}
                      className="h-touch md:h-8"
                    >
                      {draft.saving ? "Saving…" : "Save"}
                    </Button>
                    <span className="mt-1 block text-caption text-muted-foreground">
                      {row.updatedAtLabel ?? "Never saved"}
                    </span>
                    {draft.error ? (
                      <span role="alert" className="mt-1 block text-caption text-status-danger-fg">
                        {draft.error}
                      </span>
                    ) : null}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        {visible.length > 0 ? (
          <nav
            aria-label="SKU cost pages"
            className="mt-3 flex flex-wrap items-center justify-between gap-3 text-body"
          >
            <p className="text-muted-foreground">
              Showing {startIndex + 1}–{Math.min(startIndex + pageSize, visible.length)} of{" "}
              {visible.length} SKUs
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <label htmlFor="sku-page-size" className="text-caption text-muted-foreground">
                  Rows per page
                </label>
                <select
                  id="sku-page-size"
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setPage(1);
                  }}
                  className={selectClass}
                >
                  {PAGE_SIZE_OPTIONS.map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <span className="px-2 text-caption text-muted-foreground">
                  Page {safePage} of {totalPages}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  Next
                </Button>
              </div>
            </div>
          </nav>
        ) : null}
      </section>
    </div>
  );
}
