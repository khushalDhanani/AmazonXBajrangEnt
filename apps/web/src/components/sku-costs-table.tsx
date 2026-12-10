"use client";

import {
  ArrowDown,
  ArrowUp,
  ChevronsUpDown,
  Columns3,
  Download,
  Package,
  Upload,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/empty-state";
import { SkuCostEditSheet, type SkuCostRowView } from "@/components/sku-cost-edit-sheet";
import { downloadCsvFile, SkuCostImportDialog } from "@/components/sku-cost-import-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatINR, NOT_AVAILABLE } from "@/lib/format";
import { parseGstRateInput, parseInrInput } from "@/lib/inr-input";
import { NETWORK_ERROR, postSkuCost, type SavedSkuCost } from "@/lib/sku-cost-api";
import { buildSkuCostCsvExport, validateBulkRow, type BulkSkuCostRow } from "@/lib/sku-cost-csv";
import {
  computeSkuOverviewCounts,
  formatListingStatus,
  getSkuConfigStatus,
  getSkuStatusPresentation,
  matchesSkuOverviewFilter,
  type SkuOverviewFilter,
} from "@/lib/sku-cost-status";
import { cn } from "@/lib/utils";

export { NETWORK_ERROR, postSkuCost, type SavedSkuCost, type SkuCostRowView };

const selectClass =
  "h-touch rounded-lg border border-input bg-card px-2.5 text-body md:h-8 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

const PAGE_SIZE_OPTIONS = [25, 50, 100] as const;

export const SKU_COST_COLUMNS = [
  { key: "product", label: "Product" },
  { key: "sku", label: "SKU" },
  { key: "asin", label: "ASIN" },
  { key: "listingStatus", label: "Listing status" },
  { key: "cogs", label: "COGS / unit" },
  { key: "packing", label: "Packing / unit" },
  { key: "gstRate", label: "GST %" },
  { key: "gstMode", label: "GST mode" },
  { key: "status", label: "Configuration status" },
  { key: "updatedAt", label: "Last saved" },
  { key: "actions", label: "Actions" },
] as const;

export type SkuCostColumnKey = (typeof SKU_COST_COLUMNS)[number]["key"];
type SortField =
  | "product"
  | "sku"
  | "asin"
  | "listingStatus"
  | "cogs"
  | "packing"
  | "gstRate"
  | "status"
  | "updatedAt";
type SortDir = "asc" | "desc";
type ListingFilter = "all" | "BUYABLE" | "DISCOVERABLE" | "unavailable";

const HIDDEN_COLUMNS_STORAGE_KEY = "amazonxbaj.skuCosts.hiddenColumns";
const COLUMN_KEYS: readonly string[] = SKU_COST_COLUMNS.map((c) => c.key);
const STORAGE_CHANGE_EVENT = "amazonxbaj:sku-costs-hidden-columns";

function subscribeColumns(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(STORAGE_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(STORAGE_CHANGE_EVENT, onChange);
  };
}

function readStoredHiddenColumns(): string {
  try {
    return localStorage.getItem(HIDDEN_COLUMNS_STORAGE_KEY) ?? "[]";
  } catch {
    return "[]";
  }
}

function parseHiddenColumns(raw: string): SkuCostColumnKey[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter(
          (k): k is SkuCostColumnKey => typeof k === "string" && COLUMN_KEYS.includes(k),
        )
      : [];
  } catch {
    return [];
  }
}

function writeHiddenColumns(next: readonly SkuCostColumnKey[]) {
  try {
    localStorage.setItem(HIDDEN_COLUMNS_STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(STORAGE_CHANGE_EVENT));
  } catch {
    // Storage unavailable (private mode / quota).
  }
}

function formatSavedInr(input: string): string | null {
  if (!input) return null;
  const parsed = parseInrInput(input, "Amount");
  return parsed.ok && parsed.minor !== null ? formatINR(parsed.minor) : input;
}

function minorOrNull(input: string): number | null {
  if (!input) return null;
  const parsed = parseInrInput(input, "Amount");
  return parsed.ok && parsed.minor !== null ? Number(parsed.minor) : null;
}

function gstBpOrNull(input: string): number | null {
  if (!input) return null;
  const parsed = parseGstRateInput(input);
  return parsed.ok ? parsed.bp : null;
}

function compareNullableStrings(a: string | null, b: string | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a.localeCompare(b);
}

function compareNullableNumbers(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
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

function SortableHeader({
  label,
  field,
  activeField,
  activeDir,
  onSort,
  alignRight = false,
  className,
}: {
  label: string;
  field: SortField;
  activeField: SortField;
  activeDir: SortDir;
  onSort: (field: SortField) => void;
  alignRight?: boolean;
  className?: string;
}) {
  const isActive = activeField === field;
  const Icon = isActive ? (activeDir === "asc" ? ArrowUp : ArrowDown) : ChevronsUpDown;
  return (
    <TableHead
      aria-sort={isActive ? (activeDir === "asc" ? "ascending" : "descending") : "none"}
      className={cn("sticky top-0 z-10 bg-card", alignRight && "text-right", className)}
    >
      <button
        type="button"
        onClick={() => onSort(field)}
        className={cn(
          "inline-flex items-center gap-1 font-semibold hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          alignRight && "ml-auto",
          isActive && "text-foreground",
        )}
      >
        <span>{label}</span>
        <Icon aria-hidden="true" className="size-3.5 text-muted-foreground" />
      </button>
    </TableHead>
  );
}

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
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [expandedTitles, setExpandedTitles] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState(initialQuery);
  const [filter, setFilter] = useState<SkuOverviewFilter>(initialFilter);
  const [listingFilter, setListingFilter] = useState<ListingFilter>("all");
  const [sortField, setSortField] = useState<SortField>("sku");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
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
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  const hiddenRaw = useSyncExternalStore(subscribeColumns, readStoredHiddenColumns, () => "[]");
  const hiddenColumns = useMemo(() => new Set(parseHiddenColumns(hiddenRaw)), [hiddenRaw]);
  const isColumnVisible = (key: SkuCostColumnKey) => !hiddenColumns.has(key);

  function toggleColumn(key: SkuCostColumnKey) {
    const next = new Set(hiddenColumns);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    writeHiddenColumns([...next]);
  }

  const keyFor = (row: SkuCostRowView) => `${row.sellerAccountId}\0${row.sku}`;
  const accountIds = [...new Set(rows.map((r) => r.sellerAccountId))];

  const counts = useMemo(() => computeSkuOverviewCounts(rows), [rows]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = rows.filter((row) => {
      if (!matchesSkuOverviewFilter(row, filter)) return false;
      if (listingFilter === "unavailable" && row.listingStatuses !== null) return false;
      if (
        listingFilter !== "all" &&
        listingFilter !== "unavailable" &&
        !(row.listingStatuses ?? []).includes(listingFilter)
      ) {
        return false;
      }
      if (
        q &&
        ![row.sku, row.asin ?? "", row.title ?? ""].some((v) => v.toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    });

    const mult = sortDir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      let cmp = 0;
      switch (sortField) {
        case "sku":
          cmp = a.sku.localeCompare(b.sku);
          break;
        case "product":
          cmp = compareNullableStrings(a.title, b.title);
          break;
        case "asin":
          cmp = compareNullableStrings(a.asin, b.asin);
          break;
        case "listingStatus":
          cmp = compareNullableStrings(a.listingStatus, b.listingStatus);
          break;
        case "cogs":
          cmp = compareNullableNumbers(minorOrNull(a.cogsInput), minorOrNull(b.cogsInput));
          break;
        case "packing":
          cmp = compareNullableNumbers(minorOrNull(a.packingInput), minorOrNull(b.packingInput));
          break;
        case "gstRate":
          cmp = compareNullableNumbers(gstBpOrNull(a.gstRateInput), gstBpOrNull(b.gstRateInput));
          break;
        case "status":
          cmp = getSkuStatusPresentation(a).label.localeCompare(getSkuStatusPresentation(b).label);
          break;
        case "updatedAt":
          cmp = compareNullableStrings(a.updatedAtIso, b.updatedAtIso);
          break;
      }
      return cmp !== 0 ? cmp * mult : a.sku.localeCompare(b.sku);
    });
  }, [rows, query, filter, listingFilter, sortField, sortDir]);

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

  function handleSort(field: SortField) {
    if (sortField === field) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDir("asc");
    }
    setPage(1);
  }

  const editingRow = useMemo(
    () => (editingKey ? (rows.find((r) => keyFor(r) === editingKey) ?? null) : null),
    [editingKey, rows],
  );

  async function saveBulkRows(
    rowsByAccount: Map<string, BulkSkuCostRow[]>,
  ): Promise<{ ok: true; saved: number } | { ok: false; errors: string[] }> {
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
    return errors.length === 0 ? { ok: true, saved } : { ok: false, errors };
  }

  function validateBulkSelection(): Map<string, BulkSkuCostRow[]> | null {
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
      return null;
    }
    setBulkErrors([]);
    return byAccount;
  }

  function requestBulkConfirm() {
    const validated = validateBulkSelection();
    if (validated) {
      setBulkConfirmOpen(true);
    }
  }

  async function confirmApplyBulk() {
    const byAccount = validateBulkSelection();
    if (!byAccount) {
      setBulkConfirmOpen(false);
      return;
    }
    const result = await saveBulkRows(byAccount);
    if (result.ok) {
      setBulkConfirmOpen(false);
      setSelected(new Set());
      setBulk({ cogs: "", packing: "", gstRate: "", gstMode: "", effectiveFrom: "" });
    }
  }

  function cancelBulk() {
    setSelected(new Set());
    setBulk({ cogs: "", packing: "", gstRate: "", gstMode: "", effectiveFrom: "" });
    setBulkErrors([]);
  }

  async function importCsvRows(
    csvRows: BulkSkuCostRow[],
  ): Promise<{ ok: true; saved: number } | { ok: false; errors: string[] }> {
    const accountId = accountIds[0];
    if (accountIds.length !== 1 || !accountId) {
      return { ok: false, errors: ["CSV import needs exactly one seller account"] };
    }
    return saveBulkRows(new Map([[accountId, csvRows]]));
  }

  const knownSkus = useMemo(
    () => new Set(rows.filter((r) => r.sources.length > 0).map((r) => r.sku)),
    [rows],
  );

  const bulkChangingFields = useMemo(() => {
    const fields: string[] = [];
    if (bulk.cogs.trim()) fields.push(`COGS: ₹${bulk.cogs.trim()}`);
    if (bulk.packing.trim()) fields.push(`Packing: ₹${bulk.packing.trim()}`);
    if (bulk.gstRate.trim()) fields.push(`GST %: ${bulk.gstRate.trim()}%`);
    if (bulk.gstMode) fields.push(`GST mode: ${bulk.gstMode}`);
    if (bulk.effectiveFrom.trim()) fields.push(`Effective from: ${bulk.effectiveFrom.trim()}`);
    return fields;
  }, [bulk]);

  function exportCsvScope(scope: "all" | "selected" | "filtered" | "configured" | "missing") {
    let target: SkuCostRowView[] = [];
    switch (scope) {
      case "all":
        target = rows;
        break;
      case "selected":
        target = rows.filter((r) => selected.has(keyFor(r)));
        break;
      case "filtered":
        target = visible;
        break;
      case "configured":
        target = rows.filter((r) => getSkuConfigStatus(r) === "complete");
        break;
      case "missing":
        target = rows.filter((r) => getSkuConfigStatus(r) !== "complete");
        break;
    }
    if (target.length === 0) {
      toast.error("No SKUs match the selected export scope.");
      return;
    }
    downloadCsvFile(`sku-costs-${scope}.csv`, buildSkuCostCsvExport(target));
    toast.success(`Exported ${target.length} SKU(s) (saved values).`);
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
      <section
        aria-label="SKU cost overview"
        className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5"
      >
        {overviewCards.map((card) => {
          const isActive = filter === card.id;
          return (
            <button
              key={card.id}
              type="button"
              aria-pressed={isActive}
              onClick={() => applyFilter(card.id !== "all" && isActive ? "all" : card.id)}
              className={cn(
                "group/stat block rounded-xl text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                card.id === "all" && "col-span-2 sm:col-span-1",
              )}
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

      {selected.size > 0 ? (
        <Card size="sm" className="border-primary/40 bg-primary/5">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-lead">
                Bulk edit ({selected.size} SKU{selected.size === 1 ? "" : "s"} selected)
              </CardTitle>
              <Button type="button" variant="ghost" size="sm" onClick={cancelBulk} disabled={busy}>
                Cancel
              </Button>
            </div>
            <CardDescription>
              Blank fields are left unchanged (existing saved values are preserved).{" "}
              <span id="effective-from-hint">
                Effective from (YYYY-MM-DD) is optional: blank applies from now; a past date applies
                to orders bought from that day until the next saved price.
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
                    className="h-touch bg-card md:h-8"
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
                  className="h-touch bg-card md:h-8"
                />
              </div>
              <Button
                type="button"
                className="h-touch md:h-8"
                disabled={busy}
                onClick={requestBulkConfirm}
              >
                Apply changes
              </Button>
            </div>
            <p className="text-caption text-muted-foreground">
              {bulkChangingFields.length > 0
                ? `Preview: will update ${bulkChangingFields.join(", ")} across ${selected.size} selected SKU(s).`
                : `Enter at least one field above to update ${selected.size} selected SKU(s).`}
            </p>
            {bulkErrors.length > 0 ? (
              <ul role="alert" className="space-y-0.5 text-caption text-status-danger-fg">
                {bulkErrors.map((error) => (
                  <li key={error}>{error}</li>
                ))}
              </ul>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <div
        role="search"
        aria-label="Filter SKUs"
        className="flex flex-wrap items-end gap-2.5 rounded-xl border bg-card p-3 shadow-xs"
      >
        <div className="grid w-full min-w-0 gap-1 sm:min-w-56 sm:flex-1">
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
        <div className="grid gap-1">
          <label htmlFor="sku-listing-filter" className="text-caption font-medium">
            Listing status
          </label>
          <select
            id="sku-listing-filter"
            value={listingFilter}
            onChange={(e) => {
              setListingFilter(e.target.value as ListingFilter);
              setPage(1);
            }}
            className={selectClass}
          >
            <option value="all">All listings</option>
            <option value="BUYABLE">Buyable (BUYABLE)</option>
            <option value="DISCOVERABLE">Discoverable (DISCOVERABLE)</option>
            <option value="unavailable">Not in listings</option>
          </select>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => setImportOpen(true)}
          className="h-touch md:h-8"
        >
          <Upload aria-hidden="true" className="size-4" />
          Import CSV
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline" className="h-touch md:h-8">
              <Download aria-hidden="true" className="size-4" />
              Export CSV
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuLabel>Export saved costs</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => exportCsvScope("all")}>
              Export all SKUs ({rows.length})
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={selected.size === 0}
              onClick={() => exportCsvScope("selected")}
            >
              Export selected SKUs ({selected.size})
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => exportCsvScope("filtered")}>
              Export filtered SKUs ({visible.length})
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => exportCsvScope("configured")}>
              Export configured costs ({counts.complete})
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => exportCsvScope("missing")}>
              Export missing-cost SKUs ({rows.length - counts.complete})
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline" className="h-touch md:h-8">
              <Columns3 aria-hidden="true" className="size-4" />
              Columns
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuLabel>Visible columns</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {SKU_COST_COLUMNS.map((column) => (
              <DropdownMenuCheckboxItem
                key={column.key}
                checked={isColumnVisible(column.key)}
                onCheckedChange={() => toggleColumn(column.key)}
              >
                {column.label}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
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
              {isColumnVisible("product") ? (
                <SortableHeader
                  label="Product"
                  field="product"
                  activeField={sortField}
                  activeDir={sortDir}
                  onSort={handleSort}
                />
              ) : null}
              {isColumnVisible("sku") ? (
                <SortableHeader
                  label="SKU"
                  field="sku"
                  activeField={sortField}
                  activeDir={sortDir}
                  onSort={handleSort}
                  className="hidden md:table-cell"
                />
              ) : null}
              {isColumnVisible("asin") ? (
                <SortableHeader
                  label="ASIN"
                  field="asin"
                  activeField={sortField}
                  activeDir={sortDir}
                  onSort={handleSort}
                  className="hidden md:table-cell"
                />
              ) : null}
              {isColumnVisible("listingStatus") ? (
                <SortableHeader
                  label="Listing status"
                  field="listingStatus"
                  activeField={sortField}
                  activeDir={sortDir}
                  onSort={handleSort}
                  className="hidden lg:table-cell"
                />
              ) : null}
              {isColumnVisible("cogs") ? (
                <SortableHeader
                  label="COGS / unit"
                  field="cogs"
                  activeField={sortField}
                  activeDir={sortDir}
                  onSort={handleSort}
                  alignRight
                  className="hidden sm:table-cell"
                />
              ) : null}
              {isColumnVisible("packing") ? (
                <SortableHeader
                  label="Packing / unit"
                  field="packing"
                  activeField={sortField}
                  activeDir={sortDir}
                  onSort={handleSort}
                  alignRight
                  className="hidden md:table-cell"
                />
              ) : null}
              {isColumnVisible("gstRate") ? (
                <SortableHeader
                  label="GST %"
                  field="gstRate"
                  activeField={sortField}
                  activeDir={sortDir}
                  onSort={handleSort}
                  alignRight
                  className="hidden lg:table-cell"
                />
              ) : null}
              {isColumnVisible("gstMode") ? (
                <TableHead className="sticky top-0 z-10 hidden bg-card lg:table-cell">
                  GST mode
                </TableHead>
              ) : null}
              {isColumnVisible("status") ? (
                <SortableHeader
                  label="Configuration status"
                  field="status"
                  activeField={sortField}
                  activeDir={sortDir}
                  onSort={handleSort}
                />
              ) : null}
              {isColumnVisible("updatedAt") ? (
                <SortableHeader
                  label="Last saved"
                  field="updatedAt"
                  activeField={sortField}
                  activeDir={sortDir}
                  onSort={handleSort}
                  className="hidden lg:table-cell"
                />
              ) : null}
              {isColumnVisible("actions") ? (
                <TableHead className="sticky top-0 z-10 bg-card text-right">Actions</TableHead>
              ) : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {paginated.map((row) => {
              const key = keyFor(row);
              const statusPresentation = getSkuStatusPresentation(row);
              const listingPresentation = formatListingStatus(row.listingStatuses);
              const cogsText = formatSavedInr(row.cogsInput);
              const packingText = formatSavedInr(row.packingInput);
              const isTitleExpanded = expandedTitles.has(key);
              const isLongTitle = (row.title?.length ?? 0) > 70;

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
                  {isColumnVisible("product") ? (
                    <TableCell className="min-w-44 max-w-80 whitespace-normal sm:min-w-64">
                      <div className="flex items-start gap-2.5">
                        {row.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={row.imageUrl}
                            alt={row.title ?? row.sku}
                            className="size-9 shrink-0 rounded-md border object-cover"
                          />
                        ) : (
                          <div
                            aria-hidden="true"
                            className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-muted/50 text-muted-foreground"
                          >
                            <Package className="size-4" />
                          </div>
                        )}
                        <div className="min-w-0 space-y-0.5">
                          {row.title ? (
                            <div>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <p
                                    className={cn(
                                      "font-medium text-foreground",
                                      !isTitleExpanded && "line-clamp-2",
                                    )}
                                  >
                                    {row.title}
                                  </p>
                                </TooltipTrigger>
                                <TooltipContent className="max-w-sm whitespace-normal">
                                  {row.title}
                                </TooltipContent>
                              </Tooltip>
                              {isLongTitle ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedTitles((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(key)) next.delete(key);
                                      else next.add(key);
                                      return next;
                                    })
                                  }
                                  className="text-caption text-primary hover:underline"
                                >
                                  {isTitleExpanded ? "Show less" : "Show full title"}
                                </button>
                              ) : null}
                            </div>
                          ) : (
                            <p className="text-muted-foreground">
                              {NOT_AVAILABLE}
                              {row.titleReason ? (
                                <span className="block text-caption">{row.titleReason}</span>
                              ) : null}
                            </p>
                          )}
                          <p className="font-mono text-caption text-muted-foreground">
                            {row.sku}
                            {row.sources.length > 0 ? (
                              <span className="font-sans"> · {row.sources.join(" · ")}</span>
                            ) : null}
                          </p>
                          {row.flags.map((flag) => (
                            <span
                              key={flag}
                              className="block font-sans text-caption text-status-danger-fg"
                            >
                              {flag}
                            </span>
                          ))}
                        </div>
                      </div>
                    </TableCell>
                  ) : null}
                  {isColumnVisible("sku") ? (
                    <TableCell className="hidden font-mono text-caption font-semibold md:table-cell">
                      {row.sku}
                    </TableCell>
                  ) : null}
                  {isColumnVisible("asin") ? (
                    <TableCell className="hidden font-mono text-caption md:table-cell">
                      {row.asin ?? NOT_AVAILABLE}
                    </TableCell>
                  ) : null}
                  {isColumnVisible("listingStatus") ? (
                    <TableCell className="hidden lg:table-cell">
                      {listingPresentation ? (
                        <div>
                          <span className="font-medium text-foreground">
                            {listingPresentation.label}
                          </span>
                          {listingPresentation.raw ? (
                            <span className="block font-mono text-caption text-muted-foreground">
                              {listingPresentation.raw}
                            </span>
                          ) : null}
                        </div>
                      ) : (
                        <span className="text-muted-foreground">{NOT_AVAILABLE}</span>
                      )}
                    </TableCell>
                  ) : null}
                  {isColumnVisible("cogs") ? (
                    <TableCell className="hidden text-right tabular-nums sm:table-cell">
                      {cogsText ? (
                        <span className="font-medium text-foreground">{cogsText}</span>
                      ) : (
                        <span className="text-caption text-muted-foreground">Not configured</span>
                      )}
                    </TableCell>
                  ) : null}
                  {isColumnVisible("packing") ? (
                    <TableCell className="hidden text-right tabular-nums md:table-cell">
                      {packingText ? (
                        <span className="font-medium text-foreground">{packingText}</span>
                      ) : (
                        <span className="text-caption text-muted-foreground">Not configured</span>
                      )}
                    </TableCell>
                  ) : null}
                  {isColumnVisible("gstRate") ? (
                    <TableCell className="hidden text-right tabular-nums lg:table-cell">
                      {row.gstRateInput ? (
                        <span className="font-medium text-foreground">{row.gstRateInput}%</span>
                      ) : (
                        <span className="text-caption text-muted-foreground">Not configured</span>
                      )}
                    </TableCell>
                  ) : null}
                  {isColumnVisible("gstMode") ? (
                    <TableCell className="hidden lg:table-cell">
                      {row.gstMode === "exclusive" ? (
                        "Exclusive"
                      ) : row.gstMode === "inclusive" ? (
                        "Inclusive"
                      ) : (
                        <span className="text-caption text-muted-foreground">Not configured</span>
                      )}
                    </TableCell>
                  ) : null}
                  {isColumnVisible("status") ? (
                    <TableCell>
                      <Badge variant={statusPresentation.tone}>{statusPresentation.label}</Badge>
                    </TableCell>
                  ) : null}
                  {isColumnVisible("updatedAt") ? (
                    <TableCell className="hidden lg:table-cell">
                      <div className="space-y-0.5">
                        <Badge variant={row.updatedAtLabel ? "success" : "warning"}>
                          {row.updatedAtLabel ? "Saved" : "Unsaved"}
                        </Badge>
                        <span className="block text-caption text-muted-foreground">
                          {row.updatedAtLabel ?? "Never saved"}
                        </span>
                      </div>
                    </TableCell>
                  ) : null}
                  {isColumnVisible("actions") ? (
                    <TableCell className="text-right">
                      <Button
                        type="button"
                        variant="outline"
                        aria-label={`Edit costs for ${row.sku}`}
                        onClick={() => setEditingKey(key)}
                        className="h-touch md:h-8"
                      >
                        Edit Costs
                      </Button>
                    </TableCell>
                  ) : null}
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
      <SkuCostEditSheet row={editingRow} onClose={() => setEditingKey(null)} />
      <SkuCostImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        knownSkus={knownSkus}
        onImport={importCsvRows}
      />
      <Dialog open={bulkConfirmOpen} onOpenChange={setBulkConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm bulk cost update</DialogTitle>
            <DialogDescription>
              You are about to update {selected.size} selected SKU{selected.size === 1 ? "" : "s"}.
              Fields left blank will keep their existing saved values.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-body">
            <p className="font-medium">Changes to apply:</p>
            <ul className="list-disc space-y-0.5 pl-5 text-caption text-muted-foreground">
              {bulkChangingFields.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setBulkConfirmOpen(false)}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button type="button" onClick={() => void confirmApplyBulk()} disabled={busy}>
              {busy ? "Applying…" : "Confirm & Apply"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
