"use client";

import { ArrowDown, ArrowUp, ChevronsUpDown, Columns3 } from "lucide-react";
import Link from "next/link";
import { useSyncExternalStore } from "react";
import { StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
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
  marketplace: string;
  items: string;
  total: string;
  programs: string[];
  tracking: string;
  lastUpdated: string;
}

export const ORDER_COLUMNS = [
  { key: "purchaseDate", label: "Purchase date" },
  { key: "status", label: "Status" },
  { key: "channel", label: "Channel" },
  { key: "marketplace", label: "Marketplace" },
  { key: "items", label: "Items", numeric: true },
  { key: "total", label: "Order total", numeric: true },
  { key: "programs", label: "Programs" },
  { key: "tracking", label: "Tracking" },
  { key: "lastUpdated", label: "Last updated" },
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

/** The stored JSON string (a stable snapshot); storage can be unavailable in private mode. */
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

function cellContent(row: OrdersTableRow, key: OrderColumnKey) {
  switch (key) {
    case "status":
      return row.status ? <StatusBadge kind="order" status={row.status} /> : "—";
    case "programs":
      return row.programs.length === 0 ? (
        "—"
      ) : (
        <span className="flex gap-1">
          {row.programs.map((program) => (
            <Badge key={program} variant="outline">
              {program}
            </Badge>
          ))}
        </span>
      );
    default:
      return row[key];
  }
}

export function OrdersTable({
  rows,
  sorts,
  returnTo,
}: {
  rows: OrdersTableRow[];
  sorts: Partial<Record<SortableKey, ColumnSort>>;
  returnTo?: string;
}) {
  // Server render shows every column; the browser applies the remembered choice.
  const hidden = parseHiddenColumns(
    useSyncExternalStore(subscribe, readStoredHiddenColumns, () => "[]"),
  );

  function toggle(key: OrderColumnKey, visible: boolean): void {
    writeHiddenColumns(visible ? hidden.filter((column) => column !== key) : [...hidden, key]);
  }

  const columns = ORDER_COLUMNS.filter((column) => !hidden.includes(column.key));

  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" className="h-touch md:h-8">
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
      <Table containerClassName="max-h-table-viewport min-h-48 overflow-auto rounded-xl border bg-card shadow-xs">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead aria-sort={sorts.orderId?.direction} className="sticky top-0 z-10 bg-card">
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
            return (
              <TableRow key={row.id}>
                <TableCell className="font-mono text-caption font-semibold">
                  <Link
                    href={detailHref}
                    className="rounded-sm text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    {row.orderId}
                  </Link>
                </TableCell>
                {columns.map((column) => (
                  <TableCell
                    key={column.key}
                    className={cn(
                      "numeric" in column && column.numeric && "text-right",
                      (column.key === "tracking" || column.key === "marketplace") && "font-mono",
                    )}
                  >
                    {cellContent(row, column.key)}
                  </TableCell>
                ))}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
