"use client";

import { Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { BalanceBreakdownTableData } from "./balance-helpers";
import { buildBalanceBreakdownCsv } from "./csv-export";

export function downloadCsvFile(filename: string, csv: string) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function ExportBalancesButton({
  snapshotDate,
  columns,
  rows,
}: {
  snapshotDate: string;
  columns: { accountType: string; label: string }[];
  rows: {
    balanceType: string;
    label: string;
    depth: number;
    cells: { accountType: string; amountMinor: string | null; currency: string | null }[];
    totalMinor: string | null;
    totalCurrency: string | null;
  }[];
}) {
  function handleExport() {
    const tableData: BalanceBreakdownTableData = {
      columns,
      rows: rows.map((r) => ({
        ...r,
        cells: r.cells.map((c) => ({
          ...c,
          amountMinor: c.amountMinor !== null ? BigInt(c.amountMinor) : null,
        })),
        totalMinor: r.totalMinor !== null ? BigInt(r.totalMinor) : null,
      })),
    };
    const csv = buildBalanceBreakdownCsv(snapshotDate, tableData);
    downloadCsvFile(`amazon-balances-${snapshotDate}.csv`, csv);
    toast.success("Exported balance breakdown CSV");
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-touch md:h-8"
      onClick={handleExport}
    >
      <Download aria-hidden="true" className="size-3.5" />
      Export CSV
    </Button>
  );
}
