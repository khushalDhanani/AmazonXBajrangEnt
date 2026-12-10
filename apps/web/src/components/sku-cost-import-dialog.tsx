"use client";

import { CheckCircle2, Download, FileSpreadsheet, Upload } from "lucide-react";
import { useState, type ChangeEvent } from "react";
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
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  buildSkuCostCsvTemplate,
  parseSkuCostCsv,
  SKU_COST_CSV_COLUMNS,
  type BulkSkuCostRow,
} from "@/lib/sku-cost-csv";

export function downloadCsvFile(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function SkuCostImportDialog({
  open,
  onOpenChange,
  knownSkus,
  onImport,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  knownSkus: ReadonlySet<string>;
  onImport: (
    rows: BulkSkuCostRow[],
  ) => Promise<{ ok: true; saved: number } | { ok: false; errors: string[] }>;
}) {
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsedRows, setParsedRows] = useState<BulkSkuCostRow[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  const [importedCount, setImportedCount] = useState<number | null>(null);

  function resetState() {
    setFileName(null);
    setParsedRows(null);
    setErrors([]);
    setImporting(false);
    setImportedCount(null);
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setFileName(file.name);
    setImportedCount(null);

    const text = await file.text();
    const parsed = parseSkuCostCsv(text);
    if (!parsed.ok) {
      setParsedRows(null);
      setErrors(parsed.errors);
      return;
    }

    const unknown = parsed.rows.filter((r) => !knownSkus.has(r.sku)).map((r) => r.sku);
    if (unknown.length > 0) {
      setParsedRows(null);
      setErrors([
        `SKUs not found in Amazon data: ${unknown.join(", ")}. Nothing can be saved until all SKUs match Amazon records.`,
      ]);
      return;
    }

    setErrors([]);
    setParsedRows(parsed.rows);
  }

  async function handleConfirmImport() {
    if (!parsedRows || parsedRows.length === 0) return;
    setImporting(true);
    setErrors([]);
    const result = await onImport(parsedRows);
    setImporting(false);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setImportedCount(result.saved);
  }

  const currentStep = importedCount !== null ? 7 : parsedRows ? 5 : fileName ? 3 : 1;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) resetState();
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSpreadsheet aria-hidden="true" className="size-5" />
            Guided CSV Import
          </DialogTitle>
          <DialogDescription>
            Atomic import: blank cells leave existing saved values unchanged, and nothing is saved
            if any row is invalid or names an unknown Amazon SKU.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <ol className="flex flex-wrap gap-1.5 text-caption" aria-label="Import steps">
            {[
              [1, "1. Template"],
              [2, "2. Upload"],
              [3, "3. Structure"],
              [4, "4. Validate SKUs"],
              [5, "5. Preview"],
              [6, "6. Confirm"],
              [7, "7. Results"],
            ].map(([step, label]) => (
              <li key={step}>
                <Badge variant={currentStep >= Number(step) ? "info" : "neutral"}>{label}</Badge>
              </li>
            ))}
          </ol>

          <section className="space-y-2 rounded-xl border bg-muted/30 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-body font-semibold">Step 1: Download CSV template</h3>
                <p className="text-caption text-muted-foreground">
                  Columns: <code className="font-mono">{SKU_COST_CSV_COLUMNS.join(",")}</code>
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => downloadCsvFile("sku-costs-template.csv", buildSkuCostCsvTemplate())}
              >
                <Download aria-hidden="true" className="size-4" />
                Download template
              </Button>
            </div>
          </section>

          <section className="space-y-2 rounded-xl border p-3">
            <label
              htmlFor="sku-cost-csv"
              className="flex items-center gap-2 text-body font-semibold"
            >
              <Upload aria-hidden="true" className="size-4" />
              Step 2: Upload CSV file
            </label>
            <Input
              id="sku-cost-csv"
              type="file"
              accept=".csv,text/csv"
              disabled={importing}
              onChange={(e) => void handleFileChange(e)}
            />
            {fileName ? (
              <p className="text-caption text-muted-foreground">Selected file: {fileName}</p>
            ) : null}
          </section>

          {errors.length > 0 ? (
            <section
              role="alert"
              className="space-y-1.5 rounded-xl border border-status-danger-border bg-status-danger-bg p-3 text-caption text-status-danger-fg"
            >
              <p className="font-semibold">Steps 3–4 Validation failed — nothing was saved:</p>
              <ul className="list-disc space-y-0.5 pl-4">
                {errors.map((err) => (
                  <li key={err}>{err}</li>
                ))}
              </ul>
            </section>
          ) : null}

          {parsedRows && importedCount === null ? (
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-body font-semibold">
                  Step 5: Import preview ({parsedRows.length} valid row
                  {parsedRows.length === 1 ? "" : "s"})
                </h3>
                <Badge variant="success">Validated</Badge>
              </div>
              <Table containerClassName="max-h-56 overflow-auto rounded-lg border">
                <TableHeader>
                  <TableRow>
                    <TableHead>SKU</TableHead>
                    <TableHead>COGS (₹)</TableHead>
                    <TableHead>Packing (₹)</TableHead>
                    <TableHead>GST %</TableHead>
                    <TableHead>GST mode</TableHead>
                    <TableHead>Effective from</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {parsedRows.slice(0, 10).map((row) => (
                    <TableRow key={row.sku}>
                      <TableCell className="font-mono text-caption">{row.sku}</TableCell>
                      <TableCell>{row.cogs ?? "Unchanged"}</TableCell>
                      <TableCell>{row.packing ?? "Unchanged"}</TableCell>
                      <TableCell>{row.gstRate ?? "Unchanged"}</TableCell>
                      <TableCell>{row.gstMode ?? "Unchanged"}</TableCell>
                      <TableCell>{row.effectiveFrom ?? "Now"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {parsedRows.length > 10 ? (
                <p className="text-caption text-muted-foreground">
                  Showing first 10 of {parsedRows.length} rows.
                </p>
              ) : null}
            </section>
          ) : null}

          {importedCount !== null ? (
            <section
              role="status"
              className="flex items-start gap-2 rounded-xl border border-status-success-border bg-status-success-bg p-3 text-body text-status-success-fg"
            >
              <CheckCircle2 aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <div>
                <p className="font-semibold">Step 7: Import complete</p>
                <p className="text-caption">
                  Successfully saved cost updates for {importedCount} SKU(s).
                </p>
              </div>
            </section>
          ) : null}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={importing}
          >
            {importedCount !== null ? "Close" : "Cancel"}
          </Button>
          {parsedRows && importedCount === null ? (
            <Button type="button" onClick={() => void handleConfirmImport()} disabled={importing}>
              {importing ? "Importing…" : `Confirm import (${parsedRows.length})`}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
