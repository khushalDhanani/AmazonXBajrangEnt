"use client";

import type { OrderListItemPreview, OrderListPackagePreview } from "@amazonxbaj/db";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronsUpDown,
  Columns3,
  Copy,
  Download,
  ExternalLink,
  MoreHorizontal,
  Package,
  Truck,
  X,
} from "lucide-react";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { CopyTextButton } from "@/components/order-detail/copy-text-button";
import { buildOrdersCsv, formatProgramLabel } from "@/components/orders/orders-labels";
import type { AttentionInfo, ShipmentIndicator } from "@/components/orders/shipment-intelligence";
import { StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

/** One order, already formatted on the server (no bigint or Date crosses to the browser). */
export interface OrdersTableRow {
  id: string;
  orderId: string;
  purchaseDate: string;
  /** Displayed status (Amazon's, or Returned / Partially returned / Delivered). */
  status: string | null;
  channel: string;
  marketplaceName: string;
  marketplaceId: string | null;
  itemsCountLabel: string;
  itemsPreview: OrderListItemPreview[];
  total: string;
  programs: string[];
  packagesPreview: OrderListPackagePreview[];
  shipmentIndicator: ShipmentIndicator;
  attentionInfo: AttentionInfo | null;
  lastUpdated: string;
  lastUpdatedRelative: string;
}

export const ORDER_COLUMNS = [
  { key: "purchaseDate", label: "Purchase date" },
  { key: "items", label: "Product / Items" },
  { key: "total", label: "Order total", numeric: true },
  { key: "status", label: "Status" },
  { key: "channel", label: "Fulfilment" },
  { key: "marketplace", label: "Marketplace" },
  { key: "tracking", label: "Tracking" },
  { key: "lastUpdated", label: "Last updated" },
  { key: "actions", label: "Actions" },
] as const;

export type OrderColumnKey = (typeof ORDER_COLUMNS)[number]["key"];
type SortableKey = "orderId" | OrderColumnKey;

export interface ColumnSort {
  href: string;
  direction: "ascending" | "descending" | "none";
}

const HIDDEN_COLUMNS_STORAGE_KEY = "amazonxbaj.orders.hiddenColumns";
const COLUMN_KEYS: readonly string[] = ORDER_COLUMNS.map((column) => column.key);
const STORAGE_CHANGE_EVENT = "amazonxbaj:hidden-columns";

function subscribe(onChange: () => void): () => void {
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

function parseHiddenColumns(raw: string): OrderColumnKey[] {
  try {
    const stored: unknown = JSON.parse(raw);
    return Array.isArray(stored)
      ? stored.filter((key): key is OrderColumnKey => COLUMN_KEYS.includes(String(key)))
      : [];
  } catch {
    return [];
  }
}

function writeHiddenColumns(hidden: OrderColumnKey[]): void {
  try {
    localStorage.setItem(HIDDEN_COLUMNS_STORAGE_KEY, JSON.stringify(hidden));
  } catch {
    // Storage unavailable: the choice cannot be remembered.
  }
  window.dispatchEvent(new Event(STORAGE_CHANGE_EVENT));
}

function SortHeader({ label, sort }: { label: string; sort: ColumnSort | undefined }) {
  if (!sort) return <>{label}</>;
  const Icon =
    sort.direction === "ascending"
      ? ArrowUp
      : sort.direction === "descending"
        ? ArrowDown
        : ChevronsUpDown;
  return (
    <Link
      href={sort.href}
      className="inline-flex items-center gap-1 rounded-sm hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      {label}
      <Icon aria-hidden="true" className="size-3.5 text-muted-foreground" />
      <span className="sr-only">
        {sort.direction === "none" ? ", sortable" : `, sorted ${sort.direction}`}
      </span>
    </Link>
  );
}

function CompactCopyIconButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard unavailable.
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={copied ? `Copied ${label}` : `Copy ${label}`}
      className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      {copied ? (
        <Check className="size-3 text-status-success-fg" aria-hidden="true" />
      ) : (
        <Copy className="size-3" aria-hidden="true" />
      )}
    </button>
  );
}

function ItemsCell({ row }: { row: OrdersTableRow }) {
  if (row.itemsPreview.length === 0) {
    return (
      <span className="text-caption text-muted-foreground">
        {row.itemsCountLabel === "—" ? "No items" : `${row.itemsCountLabel} units`}
      </span>
    );
  }
  const primary = row.itemsPreview[0]!;
  const extraCount = row.itemsPreview.length - 1;
  const primaryLabel = primary.title ?? primary.sku ?? primary.asin ?? "Unnamed item";

  return (
    <div className="max-w-64 space-y-0.5">
      <p className="truncate font-medium text-foreground" title={primaryLabel}>
        {primaryLabel}
      </p>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-caption text-muted-foreground">
        {primary.sku ? (
          <span className="font-mono" title={`SKU: ${primary.sku}`}>
            {primary.sku}
          </span>
        ) : primary.asin ? (
          <span className="font-mono" title={`ASIN: ${primary.asin}`}>
            {primary.asin}
          </span>
        ) : null}
        {row.itemsCountLabel !== "—" ? (
          <span>
            {row.itemsCountLabel} {row.itemsCountLabel === "1" ? "unit" : "units"}
          </span>
        ) : null}
        {extraCount > 0 ? (
          <Badge variant="secondary" className="px-1.5 py-0 text-[11px]">
            +{extraCount} more
          </Badge>
        ) : null}
      </div>
    </div>
  );
}

function TrackingCell({ row }: { row: OrdersTableRow }) {
  const trackedPackages = row.packagesPreview.filter(
    (pkg): pkg is OrderListPackagePreview & { trackingNumber: string } =>
      Boolean(pkg.trackingNumber),
  );

  return (
    <div className="space-y-1">
      <Badge variant={row.shipmentIndicator.tone} className="font-normal">
        {row.shipmentIndicator.label}
      </Badge>
      {trackedPackages.length === 0 ? (
        <div className="text-caption text-muted-foreground">No tracking</div>
      ) : (
        <div className="space-y-1">
          {trackedPackages.map((pkg) => (
            <div key={pkg.trackingNumber} className="flex flex-wrap items-center gap-1">
              <CopyTextButton value={pkg.trackingNumber} label={`tracking ${pkg.trackingNumber}`} />
              {pkg.carrier ? (
                <span className="text-caption text-muted-foreground">{pkg.carrier}</span>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function cellContent(row: OrdersTableRow, key: OrderColumnKey, detailHref: string) {
  switch (key) {
    case "purchaseDate":
      return <span className="whitespace-nowrap">{row.purchaseDate}</span>;
    case "items":
      return <ItemsCell row={row} />;
    case "total":
      return <span className="font-medium tabular-nums whitespace-nowrap">{row.total}</span>;
    case "status":
      return (
        <div className="space-y-1">
          {row.status ? <StatusBadge kind="order" status={row.status} /> : "—"}
          {row.attentionInfo ? (
            <div
              className={cn(
                "flex items-start gap-1 text-caption",
                row.attentionInfo.tone === "danger"
                  ? "text-status-danger-fg"
                  : "text-status-warning-fg",
              )}
            >
              <AlertTriangle aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
              <div className="space-y-0.5">
                <div className="font-medium">{row.attentionInfo.reason}</div>
                {row.attentionInfo.deadlineLabel ? (
                  <div className="text-muted-foreground">{row.attentionInfo.deadlineLabel}</div>
                ) : null}
                {row.attentionInfo.recommendedAction ? (
                  <div className="text-muted-foreground">
                    Next: {row.attentionInfo.recommendedAction}
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      );
    case "channel":
      return (
        <div className="space-y-1">
          <span className="whitespace-nowrap">{row.channel}</span>
          {row.programs.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {row.programs.map((program) => (
                <Badge key={program} variant="outline" className="font-normal">
                  {formatProgramLabel(program)}
                </Badge>
              ))}
            </div>
          ) : null}
        </div>
      );
    case "marketplace":
      return (
        <div className="space-y-0.5">
          <div className="whitespace-nowrap">{row.marketplaceName}</div>
          {row.marketplaceId && row.marketplaceName !== row.marketplaceId ? (
            <div className="font-mono text-caption text-muted-foreground">{row.marketplaceId}</div>
          ) : null}
        </div>
      );
    case "tracking":
      return <TrackingCell row={row} />;
    case "lastUpdated":
      return (
        <div className="space-y-0.5 text-caption text-muted-foreground" title={row.lastUpdated}>
          {row.lastUpdatedRelative ? (
            <div className="font-medium text-foreground-subtle">{row.lastUpdatedRelative}</div>
          ) : null}
          <div className="whitespace-nowrap">{row.lastUpdated}</div>
        </div>
      );
    case "actions":
      return <RowActionsCell row={row} detailHref={detailHref} />;
  }
}

function RowActionsCell({ row, detailHref }: { row: OrdersTableRow; detailHref: string }) {
  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`Copied ${label}`);
    } catch {
      toast.error("Unable to copy to clipboard");
    }
  }

  const trackingNumbers = row.packagesPreview
    .map((p) => p.trackingNumber)
    .filter((t): t is string => Boolean(t));

  return (
    <div className="flex items-center gap-1">
      <Button asChild size="sm" variant="ghost" className="h-7 px-2">
        <Link href={detailHref}>
          <span>View</span>
          <ExternalLink aria-hidden="true" className="size-3.5" />
        </Link>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={`Actions for order ${row.orderId}`}
            className="size-7 p-0"
          >
            <MoreHorizontal aria-hidden="true" className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>Order actions</DropdownMenuLabel>
          <DropdownMenuItem asChild>
            <Link href={detailHref}>
              <ExternalLink aria-hidden="true" />
              View order details
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => copyText(row.orderId, `order ID ${row.orderId}`)}>
            <Copy aria-hidden="true" />
            Copy order ID
          </DropdownMenuItem>
          {row.itemsPreview.length > 0 ? (
            <DropdownMenuItem asChild>
              <Link href={detailHref}>
                <Package aria-hidden="true" />
                View product details
              </Link>
            </DropdownMenuItem>
          ) : null}
          {trackingNumbers.length > 0 ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() =>
                  copyText(
                    trackingNumbers.join(", "),
                    trackingNumbers.length === 1 ? "tracking number" : "tracking numbers",
                  )
                }
              >
                <Copy aria-hidden="true" />
                Copy tracking number
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href={detailHref}>
                  <Truck aria-hidden="true" />
                  Track shipment
                </Link>
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function downloadOrdersCsv(rows: OrdersTableRow[]) {
  const csv = buildOrdersCsv(
    rows.map((row) => ({
      orderId: row.orderId,
      purchaseDate: row.purchaseDate,
      itemsSummary:
        row.itemsPreview.map((item) => item.title ?? item.sku ?? item.asin ?? "Item").join(" | ") ||
        "No items",
      unitsLabel: row.itemsCountLabel,
      total: row.total,
      status: row.status,
      channel: row.channel,
      marketplace: row.marketplaceName,
      trackingSummary: row.packagesPreview
        .map((p) => p.trackingNumber)
        .filter((t): t is string => Boolean(t))
        .join(" | "),
      lastUpdated: row.lastUpdated,
    })),
  );
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "orders-export.csv";
  link.click();
  URL.revokeObjectURL(url);
}

export function OrdersTable({
  rows,
  sorts,
  returnTo,
  totalCount = rows.length,
}: {
  rows: OrdersTableRow[];
  sorts: Partial<Record<SortableKey, ColumnSort>>;
  returnTo?: string;
  totalCount?: number;
}) {
  // Server render shows every column; the browser applies the remembered choice.
  const hidden = parseHiddenColumns(
    useSyncExternalStore(subscribe, readStoredHiddenColumns, () => "[]"),
  );
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [exportingFiltered, setExportingFiltered] = useState(false);

  const rowIdSet = new Set(rows.map((r) => r.id));
  const activeSelectedIds = [...selectedIds].filter((id) => rowIdSet.has(id));
  const allSelected = rows.length > 0 && activeSelectedIds.length === rows.length;
  const someSelected = activeSelectedIds.length > 0 && !allSelected;

  function toggleAll() {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(rows.map((r) => r.id)));
    }
  }

  function toggleRow(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  async function copySelectedOrderIds() {
    const selectedRows = rows.filter((r) => activeSelectedIds.includes(r.id));
    const text = selectedRows.map((r) => r.orderId).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast.success(
        `Copied ${selectedRows.length} order ID${selectedRows.length === 1 ? "" : "s"}`,
      );
    } catch {
      toast.error("Unable to copy to clipboard");
    }
  }

  function toggle(key: OrderColumnKey, visible: boolean): void {
    writeHiddenColumns(visible ? hidden.filter((column) => column !== key) : [...hidden, key]);
  }

  async function handleExportFiltered() {
    setExportingFiltered(true);
    try {
      const query = returnTo && returnTo.includes("?") ? returnTo.slice(returnTo.indexOf("?")) : "";
      const response = await fetch(`/api/orders/export${query}`);
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `Export failed (HTTP ${response.status})`);
      }
      const csv = await response.text();
      const exportedCount = response.headers.get("X-Export-Count") ?? String(totalCount);
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "orders-filtered.csv";
      link.click();
      URL.revokeObjectURL(url);
      setExportDialogOpen(false);
      toast.success(`Exported ${exportedCount} matching orders`);
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "Failed to export filtered orders");
    } finally {
      setExportingFiltered(false);
    }
  }

  const columns = ORDER_COLUMNS.filter((column) => !hidden.includes(column.key));
  const selectedRows = rows.filter((r) => activeSelectedIds.includes(r.id));

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {activeSelectedIds.length > 0 ? (
          <div
            role="region"
            aria-label="Bulk order actions"
            className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-1.5 text-caption"
          >
            <span className="font-semibold text-foreground">
              {activeSelectedIds.length} selected on this page
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2"
              onClick={copySelectedOrderIds}
            >
              <Copy aria-hidden="true" className="size-3.5" />
              Copy Order IDs
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2"
              onClick={() => {
                downloadOrdersCsv(selectedRows);
                toast.success(`Exported ${selectedRows.length} selected orders`);
              }}
            >
              <Download aria-hidden="true" className="size-3.5" />
              Export selected ({selectedRows.length})
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2"
              onClick={() => setSelectedIds(new Set())}
            >
              <X aria-hidden="true" className="size-3.5" />
              Clear
            </Button>
          </div>
        ) : (
          <div />
        )}

        <div className="flex flex-wrap items-center gap-2">
          {totalCount > 0 ? (
            <Button
              type="button"
              variant="outline"
              className="h-touch md:h-8"
              onClick={() => setExportDialogOpen(true)}
            >
              <Download aria-hidden="true" />
              Export filtered ({totalCount})
            </Button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="hidden h-8 md:inline-flex">
                <Columns3 aria-hidden="true" />
                Columns
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>Show columns</DropdownMenuLabel>
              {ORDER_COLUMNS.map((column) => (
                <DropdownMenuCheckboxItem
                  key={column.key}
                  checked={!hidden.includes(column.key)}
                  onCheckedChange={(checked) => toggle(column.key, checked)}
                  onSelect={(event) => event.preventDefault()}
                >
                  {column.label}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Mobile responsive order cards (< 768px) */}
      <div className="space-y-2.5 md:hidden">
        {rows.map((row) => {
          const detailHref =
            returnTo && returnTo !== "/orders"
              ? `/orders/${row.id}?returnTo=${encodeURIComponent(returnTo)}`
              : `/orders/${row.id}`;
          const isSelected = activeSelectedIds.includes(row.id);
          const trackedPackages = row.packagesPreview.filter(
            (pkg): pkg is OrderListPackagePreview & { trackingNumber: string } =>
              Boolean(pkg.trackingNumber),
          );
          return (
            <article
              key={row.id}
              aria-label={`Order ${row.orderId}`}
              data-selected={isSelected ? "true" : "false"}
              className={cn(
                "space-y-3 rounded-xl border bg-card p-3.5 shadow-xs transition-colors",
                isSelected && "border-primary/40 bg-primary/5",
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => toggleRow(row.id)}
                    aria-label={`Select order ${row.orderId}`}
                    className="size-4 shrink-0 rounded border-input accent-primary"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1">
                      <Link
                        href={detailHref}
                        className="truncate font-mono text-caption font-semibold text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        {row.orderId}
                      </Link>
                      <CompactCopyIconButton
                        value={row.orderId}
                        label={`order ID ${row.orderId}`}
                      />
                    </div>
                    <p className="text-caption text-muted-foreground">{row.purchaseDate}</p>
                  </div>
                </div>
                <span className="shrink-0 text-body font-semibold tabular-nums">{row.total}</span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {row.status ? <StatusBadge kind="order" status={row.status} /> : null}
                <Badge variant={row.shipmentIndicator.tone} className="font-normal">
                  {row.shipmentIndicator.label}
                </Badge>
                <span className="text-caption text-muted-foreground">{row.channel}</span>
              </div>

              {row.attentionInfo ? (
                <div
                  className={cn(
                    "flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-caption",
                    row.attentionInfo.tone === "danger"
                      ? "border-status-danger-border bg-status-danger-bg text-status-danger-fg"
                      : "border-status-warning-border bg-status-warning-bg text-status-warning-fg",
                  )}
                >
                  <AlertTriangle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-medium">{row.attentionInfo.reason}</div>
                    {row.attentionInfo.deadlineLabel ? (
                      <div>{row.attentionInfo.deadlineLabel}</div>
                    ) : null}
                    {row.attentionInfo.recommendedAction ? (
                      <div>Next: {row.attentionInfo.recommendedAction}</div>
                    ) : null}
                  </div>
                </div>
              ) : null}

              <ItemsCell row={row} />

              <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-caption">
                <div className="min-w-0">
                  {trackedPackages.length === 0 ? (
                    <span className="text-muted-foreground">No tracking</span>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1">
                      <CopyTextButton
                        value={trackedPackages[0]!.trackingNumber}
                        label={`tracking ${trackedPackages[0]!.trackingNumber}`}
                      />
                      {trackedPackages.length > 1 ? (
                        <span className="text-muted-foreground">
                          +{trackedPackages.length - 1} more
                        </span>
                      ) : null}
                    </div>
                  )}
                </div>
                <RowActionsCell row={row} detailHref={detailHref} />
              </div>
            </article>
          );
        })}
      </div>

      {/* Desktop & tablet table (>= 768px) */}
      <div className="hidden md:block">
        <Table containerClassName="max-h-table-viewport min-h-48 overflow-auto rounded-xl border bg-card shadow-xs">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="sticky top-0 left-0 z-20 w-10 bg-card pr-1">
                <input
                  type="checkbox"
                  checked={allSelected}
                  ref={(el) => {
                    if (el) el.indeterminate = someSelected;
                  }}
                  onChange={toggleAll}
                  aria-label="Select all orders on this page"
                  className="size-4 rounded border-input accent-primary"
                />
              </TableHead>
              <TableHead
                aria-sort={sorts.orderId?.direction}
                className="sticky top-0 left-10 z-20 bg-card shadow-[1px_0_0_0_var(--border)]"
              >
                <SortHeader label="Order ID" sort={sorts.orderId} />
              </TableHead>
              {columns.map((column) => (
                <TableHead
                  key={column.key}
                  aria-sort={sorts[column.key]?.direction}
                  className={cn(
                    "sticky top-0 z-10 bg-card",
                    "numeric" in column && column.numeric && "text-right",
                  )}
                >
                  <SortHeader label={column.label} sort={sorts[column.key]} />
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const detailHref =
                returnTo && returnTo !== "/orders"
                  ? `/orders/${row.id}?returnTo=${encodeURIComponent(returnTo)}`
                  : `/orders/${row.id}`;
              const isSelected = activeSelectedIds.includes(row.id);
              return (
                <TableRow
                  key={row.id}
                  data-selected={isSelected ? "true" : "false"}
                  className={cn(isSelected && "bg-primary/5 hover:bg-primary/10")}
                >
                  <TableCell className="sticky left-0 z-10 w-10 bg-card pr-1">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleRow(row.id)}
                      aria-label={`Select order ${row.orderId}`}
                      className="size-4 rounded border-input accent-primary"
                    />
                  </TableCell>
                  <TableCell className="sticky left-10 z-10 bg-card font-mono text-caption font-semibold shadow-[1px_0_0_0_var(--border)]">
                    <div className="flex items-center gap-1 whitespace-nowrap">
                      <Link
                        href={detailHref}
                        className="rounded-sm text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        {row.orderId}
                      </Link>
                      <CompactCopyIconButton
                        value={row.orderId}
                        label={`order ID ${row.orderId}`}
                      />
                    </div>
                  </TableCell>
                  {columns.map((column) => (
                    <TableCell
                      key={column.key}
                      className={cn(
                        "numeric" in column && column.numeric && "text-right",
                        "align-top",
                      )}
                    >
                      {cellContent(row, column.key, detailHref)}
                    </TableCell>
                  ))}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <Dialog open={exportDialogOpen} onOpenChange={setExportDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Export filtered orders</DialogTitle>
            <DialogDescription>
              {totalCount > 10_000
                ? `This will export the first 10,000 of ${totalCount} orders matching your current filters as CSV.`
                : `This will export all ${totalCount} order${totalCount === 1 ? "" : "s"} matching your current filters as CSV (not only the ${rows.length} shown on this page).`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={exportingFiltered}
              onClick={() => setExportDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button type="button" disabled={exportingFiltered} onClick={handleExportFiltered}>
              <Download aria-hidden="true" />
              {exportingFiltered ? "Exporting…" : "Export CSV"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
