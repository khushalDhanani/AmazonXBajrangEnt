"use client";

import { Check, ChevronDown, Copy, Download, Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatStoredAmount } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { BreakdownGroupKind } from "./breakdown-helpers";
import {
  buildCategoryReportCsv,
  buildMonthlyReportCsv,
  type SerializableBreakdownData,
  type SerializableBreakdownGroup,
} from "./csv-export";
import { downloadCsvFile } from "./export-balances-button";

function parseMinor(value: string | null): bigint | null {
  return value === null ? null : BigInt(value);
}

function amountToneClass(amountMinor: string | null): string {
  const parsed = parseMinor(amountMinor);
  if (parsed === null) return "text-muted-foreground";
  if (parsed < 0n) return "text-status-danger-fg";
  if (parsed > 0n) return "text-status-success-fg";
  return "";
}

function kindBadge(kind: BreakdownGroupKind) {
  switch (kind) {
    case "income":
      return <Badge variant="success">Income</Badge>;
    case "deduction":
      return <Badge variant="danger">Deduction</Badge>;
    case "adjustment":
      return <Badge variant="neutral">Adjustment</Badge>;
  }
}

function CopyAmountButton({
  amountMinor,
  currency,
  label,
}: {
  amountMinor: string | null;
  currency: string | null;
  label: string;
}) {
  const [copied, setCopied] = useState(false);
  const formatted = formatStoredAmount(parseMinor(amountMinor), currency);
  if (amountMinor === null || currency === null) return null;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(formatted);
      setCopied(true);
      toast.success(`Copied ${label}: ${formatted}`);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Clipboard unavailable");
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={copied ? `Copied ${label}` : `Copy ${label}`}
      className="ml-1.5 inline-flex size-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      {copied ? (
        <Check aria-hidden="true" className="size-3 text-status-success-fg" />
      ) : (
        <Copy aria-hidden="true" className="size-3" />
      )}
    </button>
  );
}

export function MonthlyBreakdownClient({ data }: { data: SerializableBreakdownData }) {
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(data.groups.map((g) => [g.path, true])),
  );

  const visibleColumns = useMemo(
    () =>
      sourceFilter === "all"
        ? data.columns
        : data.columns.filter((c) => c.accountType === sourceFilter),
    [data.columns, sourceFilter],
  );

  const filteredGroups = useMemo<SerializableBreakdownGroup[]>(() => {
    const q = searchQuery.trim().toLowerCase();

    return data.groups
      .filter((group) => {
        if (categoryFilter !== "all" && group.path !== categoryFilter) return false;
        if (typeFilter !== "all" && group.kind !== typeFilter) return false;
        return true;
      })
      .map((group) => {
        const groupMatchesQuery =
          q === "" ||
          group.label.toLowerCase().includes(q) ||
          group.code.toLowerCase().includes(q) ||
          group.kind.toLowerCase().includes(q);

        const matchingRows = group.rows.filter((row) => {
          const matchesQuery =
            groupMatchesQuery ||
            row.label.toLowerCase().includes(q) ||
            row.code.toLowerCase().includes(q);
          if (!matchesQuery) return false;

          if (sourceFilter !== "all") {
            const sourceCell = row.cells.find((c) => c.accountType === sourceFilter);
            return sourceCell?.amountMinor !== null;
          }
          return true;
        });

        const visibleGroupCells =
          sourceFilter === "all"
            ? group.groupCells
            : group.groupCells.filter((c) => c.accountType === sourceFilter);

        return {
          ...group,
          groupCells: visibleGroupCells,
          rows: matchingRows.map((row) => ({
            ...row,
            cells:
              sourceFilter === "all"
                ? row.cells
                : row.cells.filter((c) => c.accountType === sourceFilter),
          })),
        };
      })
      .filter((group) => {
        if (q !== "" && group.rows.length === 0) {
          return group.label.toLowerCase().includes(q) || group.code.toLowerCase().includes(q);
        }
        if (sourceFilter !== "all") {
          const hasGroupAmount = group.groupCells.some((c) => c.amountMinor !== null);
          return hasGroupAmount || group.rows.length > 0;
        }
        return true;
      });
  }, [data.groups, categoryFilter, sourceFilter, typeFilter, searchQuery]);

  const hasActiveFilters =
    categoryFilter !== "all" ||
    sourceFilter !== "all" ||
    typeFilter !== "all" ||
    searchQuery.trim() !== "";

  function setAllOpen(open: boolean) {
    setOpenGroups(Object.fromEntries(data.groups.map((g) => [g.path, open])));
  }

  function resetFilters() {
    setCategoryFilter("all");
    setSourceFilter("all");
    setTypeFilter("all");
    setSearchQuery("");
  }

  function handleExportMonthly() {
    const csv = buildMonthlyReportCsv(data);
    downloadCsvFile(`monthly-financial-summary-${data.monthYm}.csv`, csv);
    toast.success("Downloaded monthly report CSV");
  }

  function handleExportCategories() {
    const csv = buildCategoryReportCsv(data.monthYm, visibleColumns, filteredGroups);
    downloadCsvFile(`monthly-category-breakdown-${data.monthYm}.csv`, csv);
    toast.success("Exported category-wise report CSV");
  }

  const visibleNetCells =
    sourceFilter === "all"
      ? data.netProceeds.cells
      : data.netProceeds.cells.filter((c) => c.accountType === sourceFilter);

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2.5 rounded-xl border bg-card p-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-52 flex-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search category or Amazon code (e.g. SALES, Advertising)…"
              aria-label="Search financial categories"
              className="h-touch pl-8 md:h-8"
            />
          </div>

          <Select value={categoryFilter} onValueChange={setCategoryFilter}>
            <SelectTrigger
              aria-label="Filter by transaction category"
              className="h-touch min-w-36 md:h-8"
            >
              <SelectValue placeholder="All categories" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All categories</SelectItem>
              {data.groups.map((g) => (
                <SelectItem key={g.path} value={g.path}>
                  {g.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={sourceFilter} onValueChange={setSourceFilter}>
            <SelectTrigger
              aria-label="Filter by transaction source"
              className="h-touch min-w-40 md:h-8"
            >
              <SelectValue placeholder="All sources" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All sources</SelectItem>
              {data.columns.map((c) => (
                <SelectItem key={c.accountType} value={c.accountType}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={typeFilter} onValueChange={setTypeFilter}>
            <SelectTrigger
              aria-label="Filter by transaction type"
              className="h-touch min-w-32 md:h-8"
            >
              <SelectValue placeholder="All types" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All types</SelectItem>
              <SelectItem value="income">Income</SelectItem>
              <SelectItem value="deduction">Deduction</SelectItem>
              <SelectItem value="adjustment">Adjustment</SelectItem>
            </SelectContent>
          </Select>

          {hasActiveFilters ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-touch md:h-8"
              onClick={resetFilters}
            >
              <X aria-hidden="true" className="size-3.5" />
              Clear filters
            </Button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-touch md:h-8"
              onClick={() => setAllOpen(true)}
            >
              Expand all
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-touch md:h-8"
              onClick={() => setAllOpen(false)}
            >
              Collapse all
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-touch md:h-8"
              onClick={handleExportCategories}
            >
              <Download aria-hidden="true" className="size-3.5" />
              Export category CSV
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-touch md:h-8"
              onClick={handleExportMonthly}
            >
              <Download aria-hidden="true" className="size-3.5" />
              Download monthly CSV
            </Button>
          </div>
        </div>
      </div>

      {filteredGroups.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-body text-muted-foreground">
            No categories match the current filters.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {filteredGroups.map((group) => {
            const isOpen = openGroups[group.path] ?? true;
            const entryCount = group.rows.length;
            return (
              <div key={group.path} className="overflow-hidden rounded-xl border bg-card shadow-xs">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenGroups((prev) => ({ ...prev, [group.path]: !isOpen }))}
                  className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left select-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 overflow-hidden">
                    <span className="text-body font-semibold">{group.label}</span>
                    {kindBadge(group.kind)}
                    <span className="break-all font-mono text-caption text-muted-foreground">
                      {group.code}
                    </span>
                    {entryCount > 0 ? (
                      <span className="text-caption text-muted-foreground">
                        · {entryCount} {entryCount === 1 ? "category" : "categories"}
                      </span>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 items-center gap-3">
                    <span
                      className={cn(
                        "text-body font-semibold tabular-nums",
                        amountToneClass(group.totalMinor),
                      )}
                    >
                      {formatStoredAmount(parseMinor(group.totalMinor), group.totalCurrency)}
                    </span>
                    <ChevronDown
                      aria-hidden="true"
                      className={cn(
                        "size-4 text-muted-foreground transition-transform",
                        isOpen && "rotate-180",
                      )}
                    />
                  </div>
                </button>

                {isOpen ? (
                  <div className="border-t">
                    <div className="divide-y md:hidden">
                      {group.rows.length > 0 ? (
                        group.rows.map((row) => (
                          <div
                            key={row.path}
                            className={cn("space-y-1.5 px-4 py-3", row.depth >= 2 && "pl-7")}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-body font-medium">{row.label}</p>
                                <p className="font-mono text-caption text-muted-foreground">
                                  {row.code}
                                </p>
                              </div>
                              <div className="flex shrink-0 items-center">
                                <span
                                  className={cn(
                                    "text-body font-semibold tabular-nums",
                                    amountToneClass(row.totalMinor),
                                  )}
                                >
                                  {formatStoredAmount(
                                    parseMinor(row.totalMinor),
                                    row.totalCurrency,
                                  )}
                                </span>
                                <CopyAmountButton
                                  amountMinor={row.totalMinor}
                                  currency={row.totalCurrency}
                                  label={row.label}
                                />
                              </div>
                            </div>
                            <div className="grid grid-cols-1 gap-1 text-caption text-muted-foreground sm:grid-cols-2">
                              {row.cells.map((cell, idx) => (
                                <div
                                  key={cell.accountType}
                                  className="flex items-baseline justify-between gap-2"
                                >
                                  <span>{visibleColumns[idx]?.label}:</span>
                                  <span
                                    className={cn(
                                      "tabular-nums",
                                      amountToneClass(cell.amountMinor),
                                    )}
                                  >
                                    {formatStoredAmount(
                                      parseMinor(cell.amountMinor),
                                      cell.currency,
                                    )}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))
                      ) : (
                        <p className="px-4 py-3 text-caption text-muted-foreground">
                          No sub-categories reported by Amazon under {group.label}.
                        </p>
                      )}
                      <div className="flex items-center justify-between gap-2 bg-muted/30 px-4 py-2.5 text-body font-semibold">
                        <span>{group.label} total</span>
                        <span className={cn("tabular-nums", amountToneClass(group.totalMinor))}>
                          {formatStoredAmount(parseMinor(group.totalMinor), group.totalCurrency)}
                        </span>
                      </div>
                    </div>

                    <div className="hidden md:block">
                      <Table containerClassName="overflow-auto">
                        <TableHeader>
                          <TableRow className="hover:bg-transparent">
                            <TableHead>Category</TableHead>
                            {visibleColumns.map((col) => (
                              <TableHead key={col.accountType} className="text-right">
                                {col.label}
                              </TableHead>
                            ))}
                            <TableHead className="text-right">Total</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {group.rows.length > 0 ? (
                            group.rows.map((row) => (
                              <TableRow key={row.path}>
                                <TableCell className={row.depth >= 2 ? "pl-8" : undefined}>
                                  <div className="flex flex-col">
                                    <span className="font-medium">{row.label}</span>
                                    <span className="font-mono text-caption text-muted-foreground">
                                      {row.code}
                                    </span>
                                  </div>
                                </TableCell>
                                {row.cells.map((cell) => (
                                  <TableCell
                                    key={cell.accountType}
                                    className={cn(
                                      "text-right tabular-nums",
                                      amountToneClass(cell.amountMinor),
                                    )}
                                  >
                                    {formatStoredAmount(
                                      parseMinor(cell.amountMinor),
                                      cell.currency,
                                    )}
                                  </TableCell>
                                ))}
                                <TableCell
                                  className={cn(
                                    "text-right font-medium tabular-nums",
                                    amountToneClass(row.totalMinor),
                                  )}
                                >
                                  <span className="inline-flex items-center justify-end">
                                    <span>
                                      {formatStoredAmount(
                                        parseMinor(row.totalMinor),
                                        row.totalCurrency,
                                      )}
                                    </span>
                                    <CopyAmountButton
                                      amountMinor={row.totalMinor}
                                      currency={row.totalCurrency}
                                      label={row.label}
                                    />
                                  </span>
                                </TableCell>
                              </TableRow>
                            ))
                          ) : (
                            <TableRow>
                              <TableCell
                                colSpan={visibleColumns.length + 2}
                                className="text-caption text-muted-foreground"
                              >
                                No sub-categories reported by Amazon under {group.label}.
                              </TableCell>
                            </TableRow>
                          )}

                          <TableRow className="bg-muted/30 font-semibold hover:bg-muted/30">
                            <TableCell>{group.label} total</TableCell>
                            {group.groupCells.map((cell) => (
                              <TableCell
                                key={cell.accountType}
                                className={cn(
                                  "text-right tabular-nums",
                                  amountToneClass(cell.amountMinor),
                                )}
                              >
                                {formatStoredAmount(parseMinor(cell.amountMinor), cell.currency)}
                              </TableCell>
                            ))}
                            <TableCell
                              className={cn(
                                "text-right tabular-nums",
                                amountToneClass(group.totalMinor),
                              )}
                            >
                              <span className="inline-flex items-center justify-end">
                                <span>
                                  {formatStoredAmount(
                                    parseMinor(group.totalMinor),
                                    group.totalCurrency,
                                  )}
                                </span>
                                <CopyAmountButton
                                  amountMinor={group.totalMinor}
                                  currency={group.totalCurrency}
                                  label={`${group.label} total`}
                                />
                              </span>
                            </TableCell>
                          </TableRow>
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      <Card className="border-status-info-border bg-status-info-bg/40">
        <CardContent className="p-0">
          <div className="space-y-2 p-4 md:hidden">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-body font-semibold">Amazon-reported net proceeds</p>
                <p className="text-caption text-muted-foreground">
                  Combined account-level total for the selected period
                </p>
              </div>
              <div className="flex shrink-0 items-center">
                <span className="text-lead font-bold tabular-nums">
                  {formatStoredAmount(
                    parseMinor(data.netProceeds.totalMinor),
                    data.netProceeds.totalCurrency,
                  )}
                </span>
                <CopyAmountButton
                  amountMinor={data.netProceeds.totalMinor}
                  currency={data.netProceeds.totalCurrency}
                  label="Net proceeds"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-1 border-t pt-2 text-caption text-muted-foreground sm:grid-cols-2">
              {visibleNetCells.map((cell, idx) => (
                <div key={cell.accountType} className="flex items-baseline justify-between gap-2">
                  <span>{visibleColumns[idx]?.label}:</span>
                  <span className="font-medium tabular-nums text-foreground">
                    {formatStoredAmount(parseMinor(cell.amountMinor), cell.currency)}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="hidden md:block">
            <Table containerClassName="overflow-auto">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="font-semibold text-foreground">Net proceeds</TableHead>
                  {visibleColumns.map((col) => (
                    <TableHead key={col.accountType} className="text-right">
                      {col.label}
                    </TableHead>
                  ))}
                  <TableHead className="text-right font-semibold text-foreground">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow className="border-0 font-semibold hover:bg-transparent">
                  <TableCell>
                    <div className="flex flex-col">
                      <span>Amazon-reported net proceeds</span>
                      <span className="text-caption font-normal text-muted-foreground">
                        Combined account-level total for the selected period
                      </span>
                    </div>
                  </TableCell>
                  {visibleNetCells.map((cell) => (
                    <TableCell key={cell.accountType} className="text-right tabular-nums">
                      {formatStoredAmount(parseMinor(cell.amountMinor), cell.currency)}
                    </TableCell>
                  ))}
                  <TableCell className="text-right text-lead font-bold tabular-nums">
                    <span className="inline-flex items-center justify-end">
                      <span>
                        {formatStoredAmount(
                          parseMinor(data.netProceeds.totalMinor),
                          data.netProceeds.totalCurrency,
                        )}
                      </span>
                      <CopyAmountButton
                        amountMinor={data.netProceeds.totalMinor}
                        currency={data.netProceeds.totalCurrency}
                        label="Net proceeds"
                      />
                    </span>
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
