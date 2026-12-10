import { parseIstDay } from "@amazonxbaj/shared";
import { parseGstRateInput, parseInrInput } from "@/lib/inr-input";

/** One SKU's inputs for a bulk save. An absent field is left unchanged. */
export interface BulkSkuCostRow {
  sku: string;
  cogs?: string;
  packing?: string;
  gstRate?: string;
  gstMode?: "inclusive" | "exclusive";
  /** YYYY-MM-DD (Asia/Kolkata) the price starts; absent = now. */
  effectiveFrom?: string;
}

export const SKU_COST_CSV_COLUMNS = [
  "sku",
  "cogs",
  "packing",
  "gst_percent",
  "gst_mode",
  "effective_from",
] as const;

/** Parses an effective date (YYYY-MM-DD, Asia/Kolkata day start); today or earlier only. */
export function parseEffectiveDate(
  value: string,
): { ok: true; date: Date } | { ok: false; error: string } {
  let date: Date;
  try {
    date = parseIstDay(value.trim());
  } catch {
    return { ok: false, error: "Effective date must be a date as YYYY-MM-DD" };
  }
  if (date.getTime() > Date.now()) {
    return { ok: false, error: "Effective date must be today or earlier" };
  }
  return { ok: true, date };
}

/** Splits CSV text into rows of cells (RFC 4180 quoting: "a,b" and "" inside quotes). */
function splitCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/**
 * Validates one row's inputs. Blank values are left out (unchanged), never treated as zero.
 * Returns the row or an error message.
 */
export function validateBulkRow(input: {
  sku: string;
  cogs?: string;
  packing?: string;
  gstRate?: string;
  gstMode?: string;
  effectiveFrom?: string;
}): { ok: true; row: BulkSkuCostRow } | { ok: false; error: string } {
  const sku = input.sku.trim();
  if (!sku) return { ok: false, error: "SKU is empty" };
  const row: BulkSkuCostRow = { sku };
  const cogs = input.cogs?.trim();
  if (cogs) {
    const parsed = parseInrInput(cogs, "COGS");
    if (!parsed.ok) return { ok: false, error: parsed.error };
    row.cogs = cogs;
  }
  const packing = input.packing?.trim();
  if (packing) {
    const parsed = parseInrInput(packing, "Packing");
    if (!parsed.ok) return { ok: false, error: parsed.error };
    row.packing = packing;
  }
  const gstRate = input.gstRate?.trim();
  if (gstRate) {
    const parsed = parseGstRateInput(gstRate);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    row.gstRate = gstRate;
  }
  const gstMode = input.gstMode?.trim().toLowerCase();
  if (gstMode) {
    if (gstMode !== "inclusive" && gstMode !== "exclusive") {
      return { ok: false, error: "GST mode must be inclusive or exclusive" };
    }
    row.gstMode = gstMode;
  }
  if (Object.keys(row).length === 1) {
    return { ok: false, error: "No values to save (all cells blank)" };
  }
  const effectiveFrom = input.effectiveFrom?.trim();
  if (effectiveFrom) {
    const parsed = parseEffectiveDate(effectiveFrom);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    row.effectiveFrom = effectiveFrom;
  }
  return { ok: true, row };
}

/**
 * Parses a SKU cost CSV. The header must name only columns from SKU_COST_CSV_COLUMNS and must
 * include `sku`. Blank cells leave the saved value unchanged. All rows are validated; any error
 * rejects the whole file.
 */
export function parseSkuCostCsv(
  text: string,
): { ok: true; rows: BulkSkuCostRow[] } | { ok: false; errors: string[] } {
  const [header, ...lines] = splitCsv(text.replace(/^﻿/, ""));
  if (!header) return { ok: false, errors: ["The file is empty"] };
  const columns = header.map((c) => c.trim().toLowerCase());
  const errors: string[] = [];
  const unknown = columns.filter((c) => !(SKU_COST_CSV_COLUMNS as readonly string[]).includes(c));
  if (unknown.length > 0) errors.push(`Unknown column(s): ${unknown.join(", ")}`);
  if (!columns.includes("sku")) errors.push("Missing required column: sku");
  if (new Set(columns).size !== columns.length) errors.push("Duplicate column names");
  if (errors.length > 0) return { ok: false, errors };
  if (lines.length === 0) return { ok: false, errors: ["No data rows"] };

  const rows: BulkSkuCostRow[] = [];
  const seen = new Set<string>();
  lines.forEach((cells, index) => {
    const line = index + 2;
    if (cells.length !== columns.length) {
      errors.push(`Line ${line}: expected ${columns.length} cells, found ${cells.length}`);
      return;
    }
    const cell = (name: string) => {
      const at = columns.indexOf(name);
      return at === -1 ? undefined : cells[at];
    };
    const result = validateBulkRow({
      sku: cell("sku") ?? "",
      cogs: cell("cogs"),
      packing: cell("packing"),
      gstRate: cell("gst_percent"),
      gstMode: cell("gst_mode"),
      effectiveFrom: cell("effective_from"),
    });
    if (!result.ok) {
      errors.push(`Line ${line}: ${result.error}`);
      return;
    }
    if (seen.has(result.row.sku)) {
      errors.push(`Line ${line}: SKU ${result.row.sku} appears more than once`);
      return;
    }
    seen.add(result.row.sku);
    rows.push(result.row);
  });
  return errors.length > 0 ? { ok: false, errors } : { ok: true, rows };
}

function escapeCsvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Returns a blank CSV template with the exact columns accepted by parseSkuCostCsv. */
export function buildSkuCostCsvTemplate(): string {
  return `${SKU_COST_CSV_COLUMNS.join(",")}\n`;
}

export interface SkuCostExportRow {
  sku: string;
  cogsInput: string;
  packingInput: string;
  gstRateInput: string;
  gstMode: "inclusive" | "exclusive" | null;
}

/**
 * Exports saved SKU cost values in the exact SKU_COST_CSV_COLUMNS format so exported files can be
 * edited and re-imported directly. Unset values stay blank (never defaulted to zero).
 */
export function buildSkuCostCsvExport(rows: readonly SkuCostExportRow[]): string {
  const header = SKU_COST_CSV_COLUMNS.join(",");
  const lines = rows.map((row) =>
    [row.sku, row.cogsInput, row.packingInput, row.gstRateInput, row.gstMode ?? "", ""]
      .map(escapeCsvCell)
      .join(","),
  );
  return [header, ...lines].join("\n") + "\n";
}
