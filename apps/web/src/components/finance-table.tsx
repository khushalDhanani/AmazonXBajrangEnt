"use client";

import { ArrowDown, ArrowUp, ChevronsUpDown, Columns3, Download } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, useSyncExternalStore } from "react";
import { StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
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

export interface FinanceTableRowView {
  id: string;
  amazonOrderId: string;
  purchaseDateIso: string;
  purchaseDateLabel: string;
  displayStatus: string | null;
  financeStatus: "posted" | "deferred" | "pending" | "not_applicable";
  productChargesMinor: string | null;
  productChargesFormatted: string;
  taxFormatted: string;
  tcsFormatted: string;
  amazonFeesMinor: string | null;
  amazonFeesFormatted: string;
  promoRebatesFormatted: string;
  otherChargesFormatted: string;
  netSettlementMinor: string | null;
  netSettlementFormatted: string;
}

export const FINANCE_TABLE_COLUMNS = [
  { key: "purchaseDate", label: "Purchase date" },
  { key: "orderStatus", label: "Order status" },
  { key: "financeStatus", label: "Finance" },
  { key: "productCharges", label: "Product charges" },
  { key: "tax", label: "Tax" },
  { key: "tcs", label: "TCS" },
  { key: "amazonFees", label: "Amazon fees" },
  { key: "promotions", label: "Promotions" },
  { key: "otherCharges", label: "Other / unclassified" },
  { key: "netSettlement", label: "Net settlement" },
] as const;

export type FinanceColumnKey = (typeof FINANCE_TABLE_COLUMNS)[number]["key"];
type SortField = "orderId" | "purchaseDate" | "productCharges" | "amazonFees" | "netSettlement";
type SortDir = "asc" | "desc";

const HIDDEN_COLUMNS_STORAGE_KEY = "amazonxbaj.finance.hiddenColumns";
const COLUMN_KEYS: readonly string[] = FINANCE_TABLE_COLUMNS.map((c) => c.key);
const STORAGE_CHANGE_EVENT = "amazonxbaj:finance-hidden-columns";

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

function parseHiddenColumns(raw: string): FinanceColumnKey[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter(
          (k): k is FinanceColumnKey => typeof k === "string" && COLUMN_KEYS.includes(k),
        )
      : [];
  } catch {
    return [];
  }
}

function writeHiddenColumns(next: readonly FinanceColumnKey[]) {
  try {
    localStorage.setItem(HIDDEN_COLUMNS_STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(STORAGE_CHANGE_EVENT));
  } catch {
    // Storage unavailable.
  }
}

function FinanceStatusBadge({ status }: { status: FinanceTableRowView["financeStatus"] }) {
  switch (status) {
    case "posted":
      return <Badge variant="success">Posted</Badge>;
    case "deferred":
      return <Badge variant="info">Deferred</Badge>;
    case "pending":
      return <Badge variant="warning">Pending</Badge>;
    case "not_applicable":
      return <Badge variant="neutral">Not applicable</Badge>;
  }
}

function compareNullableBigIntStrings(a: string | null, b: string | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const diff = BigInt(a) - BigInt(b);
  return diff > 0n ? 1 : diff < 0n ? -1 : 0;
}

function escapeCsvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function downloadFinanceCsv(rows: readonly FinanceTableRowView[]) {
  const header = [
    "order_id",
    "purchase_date",
    "order_status",
    "finance_status",
    "product_charges",
    "tax",
    "tcs",
    "amazon_fees",
    "promotions",
    "other_unclassified",
    "net_settlement",
  ].join(",");
  const lines = rows.map((row) =>
    [
      row.amazonOrderId,
      row.purchaseDateLabel,
      row.displayStatus ?? "",
      row.financeStatus,
      row.productChargesFormatted,
      row.taxFormatted,
      row.tcsFormatted,
      row.amazonFeesFormatted,
      row.promoRebatesFormatted,
      row.otherChargesFormatted,
      row.netSettlementFormatted,
    ]
      .map(escapeCsvCell)
      .join(","),
  );
  const blob = new Blob([[header, ...lines].join("\n") + "\n"], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "finance-orders.csv";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function SortHead({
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

export function FinanceTable({ rows }: { rows: FinanceTableRowView[] }) {
  const [sortField, setSortField] = useState<SortField>("purchaseDate");
  const [sortDir, setSortDir] = useState<SortDir>("desc");

  const hiddenRaw = useSyncExternalStore(subscribeColumns, readStoredHiddenColumns, () => "[]");
  const hiddenColumns = useMemo(() => new Set(parseHiddenColumns(hiddenRaw)), [hiddenRaw]);
  const isVisible = (key: FinanceColumnKey) => !hiddenColumns.has(key);

  function toggleColumn(key: FinanceColumnKey) {
    const next = new Set(hiddenColumns);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    writeHiddenColumns([...next]);
  }

  function handleSort(field: SortField) {
    if (sortField === field) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDir(field === "purchaseDate" ? "desc" : "asc");
    }
  }

  const sortedRows = useMemo(() => {
    const mult = sortDir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      let cmp = 0;
      switch (sortField) {
        case "orderId":
          cmp = a.amazonOrderId.localeCompare(b.amazonOrderId);
          break;
        case "purchaseDate":
          cmp = a.purchaseDateIso.localeCompare(b.purchaseDateIso);
          break;
        case "productCharges":
          cmp = compareNullableBigIntStrings(a.productChargesMinor, b.productChargesMinor);
          break;
        case "amazonFees":
          cmp = compareNullableBigIntStrings(a.amazonFeesMinor, b.amazonFeesMinor);
          break;
        case "netSettlement":
          cmp = compareNullableBigIntStrings(a.netSettlementMinor, b.netSettlementMinor);
          break;
      }
      return cmp !== 0 ? cmp * mult : a.amazonOrderId.localeCompare(b.amazonOrderId);
    });
  }, [rows, sortField, sortDir]);

  const orderGroupSpan =
    1 +
    (isVisible("purchaseDate") ? 1 : 0) +
    (isVisible("orderStatus") ? 1 : 0) +
    (isVisible("financeStatus") ? 1 : 0);
  const financeGroupSpan =
    (isVisible("productCharges") ? 1 : 0) +
    (isVisible("tax") ? 1 : 0) +
    (isVisible("tcs") ? 1 : 0) +
    (isVisible("amazonFees") ? 1 : 0) +
    (isVisible("promotions") ? 1 : 0) +
    (isVisible("otherCharges") ? 1 : 0) +
    (isVisible("netSettlement") ? 1 : 0);

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => downloadFinanceCsv(sortedRows)}
        >
          <Download aria-hidden="true" className="size-4" />
          Export CSV
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline" size="sm">
              <Columns3 aria-hidden="true" className="size-4" />
              Columns
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuLabel>Visible columns</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {FINANCE_TABLE_COLUMNS.map((column) => (
              <DropdownMenuCheckboxItem
                key={column.key}
                checked={isVisible(column.key)}
                onCheckedChange={() => toggleColumn(column.key)}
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
            <TableHead colSpan={orderGroupSpan} className="bg-card">
              Order (Amazon Orders API)
            </TableHead>
            {financeGroupSpan > 0 ? (
              <TableHead colSpan={financeGroupSpan} className="border-l bg-card">
                Amazon Finances API transactions
              </TableHead>
            ) : null}
          </TableRow>
          <TableRow className="hover:bg-transparent">
            <SortHead
              label="Order ID"
              field="orderId"
              activeField={sortField}
              activeDir={sortDir}
              onSort={handleSort}
            />
            {isVisible("purchaseDate") ? (
              <SortHead
                label="Purchase date"
                field="purchaseDate"
                activeField={sortField}
                activeDir={sortDir}
                onSort={handleSort}
              />
            ) : null}
            {isVisible("orderStatus") ? (
              <TableHead className="sticky top-0 z-10 bg-card">Order status</TableHead>
            ) : null}
            {isVisible("financeStatus") ? (
              <TableHead className="sticky top-0 z-10 bg-card">Finance</TableHead>
            ) : null}
            {isVisible("productCharges") ? (
              <SortHead
                label="Product charges"
                field="productCharges"
                activeField={sortField}
                activeDir={sortDir}
                onSort={handleSort}
                alignRight
                className="border-l"
              />
            ) : null}
            {isVisible("tax") ? (
              <TableHead className="sticky top-0 z-10 bg-card text-right">Tax</TableHead>
            ) : null}
            {isVisible("tcs") ? (
              <TableHead className="sticky top-0 z-10 bg-card text-right">TCS</TableHead>
            ) : null}
            {isVisible("amazonFees") ? (
              <SortHead
                label="Amazon fees"
                field="amazonFees"
                activeField={sortField}
                activeDir={sortDir}
                onSort={handleSort}
                alignRight
              />
            ) : null}
            {isVisible("promotions") ? (
              <TableHead className="sticky top-0 z-10 bg-card text-right">Promotions</TableHead>
            ) : null}
            {isVisible("otherCharges") ? (
              <TableHead className="sticky top-0 z-10 bg-card text-right">
                Other / unclassified
              </TableHead>
            ) : null}
            {isVisible("netSettlement") ? (
              <SortHead
                label="Net settlement"
                field="netSettlement"
                activeField={sortField}
                activeDir={sortDir}
                onSort={handleSort}
                alignRight
              />
            ) : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {sortedRows.map((row) => (
            <TableRow key={row.id} className="[&>td]:py-2">
              <TableCell className="font-mono text-caption font-semibold">
                <Link
                  href={`/orders/${row.id}`}
                  className="rounded-sm text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {row.amazonOrderId}
                </Link>
              </TableCell>
              {isVisible("purchaseDate") ? (
                <TableCell className="text-caption">{row.purchaseDateLabel}</TableCell>
              ) : null}
              {isVisible("orderStatus") ? (
                <TableCell>
                  {row.displayStatus ? (
                    <StatusBadge kind="order" status={row.displayStatus} />
                  ) : (
                    "Not available"
                  )}
                </TableCell>
              ) : null}
              {isVisible("financeStatus") ? (
                <TableCell>
                  <FinanceStatusBadge status={row.financeStatus} />
                </TableCell>
              ) : null}
              {isVisible("productCharges") ? (
                <TableCell className="border-l text-right tabular-nums">
                  {row.productChargesFormatted}
                </TableCell>
              ) : null}
              {isVisible("tax") ? (
                <TableCell className="text-right tabular-nums">{row.taxFormatted}</TableCell>
              ) : null}
              {isVisible("tcs") ? (
                <TableCell className="text-right tabular-nums">{row.tcsFormatted}</TableCell>
              ) : null}
              {isVisible("amazonFees") ? (
                <TableCell className="text-right tabular-nums">{row.amazonFeesFormatted}</TableCell>
              ) : null}
              {isVisible("promotions") ? (
                <TableCell className="text-right tabular-nums">
                  {row.promoRebatesFormatted}
                </TableCell>
              ) : null}
              {isVisible("otherCharges") ? (
                <TableCell className="text-right tabular-nums">
                  {row.otherChargesFormatted}
                </TableCell>
              ) : null}
              {isVisible("netSettlement") ? (
                <TableCell className="text-right font-medium tabular-nums">
                  {row.netSettlementFormatted}
                  {row.financeStatus === "deferred" ? (
                    <span className="block text-caption font-normal text-muted-foreground">
                      Not yet released
                    </span>
                  ) : null}
                </TableCell>
              ) : null}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
