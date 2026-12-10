import type { BalanceBreakdownTableData } from "./balance-helpers";
import type { BreakdownGroupKind } from "./breakdown-helpers";

export interface SerializableCell {
  accountType: string;
  amountMinor: string | null;
  currency: string | null;
}

export interface SerializableBreakdownRow {
  path: string;
  code: string;
  label: string;
  depth: number;
  cells: SerializableCell[];
  totalMinor: string | null;
  totalCurrency: string | null;
}

export interface SerializableBreakdownGroup {
  path: string;
  code: string;
  label: string;
  kind: BreakdownGroupKind;
  groupCells: SerializableCell[];
  totalMinor: string | null;
  totalCurrency: string | null;
  rows: SerializableBreakdownRow[];
}

export interface SerializableBreakdownData {
  monthYm: string;
  periodStart: string;
  periodEnd: string;
  columns: { accountType: string; label: string }[];
  groups: SerializableBreakdownGroup[];
  netProceeds: {
    cells: SerializableCell[];
    totalMinor: string | null;
    totalCurrency: string | null;
  };
}

/** Converts integer paise (as string or bigint) to exact decimal rupees without float math. */
export function paiseToDecimalString(minor: string | bigint | null): string {
  if (minor === null) return "";
  const value = typeof minor === "bigint" ? minor : BigInt(minor);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = (abs / 100n).toString();
  const frac = (abs % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${whole}.${frac}`;
}

export function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function toCsv(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const lines = [headers.map(csvEscape).join(",")];
  for (const row of rows) {
    lines.push(row.map(csvEscape).join(","));
  }
  return lines.join("\n");
}

/** Builds the full monthly financial summary CSV (groups, categories, and net proceeds). */
export function buildMonthlyReportCsv(data: SerializableBreakdownData): string {
  const headers = [
    "Month",
    "Period Start",
    "Period End",
    "Group",
    "Category",
    "Amazon Code",
    "Type",
    ...data.columns.map((c) => c.label),
    "Total",
    "Currency",
  ];

  const rows: string[][] = [];
  for (const group of data.groups) {
    for (const row of group.rows) {
      rows.push([
        data.monthYm,
        data.periodStart,
        data.periodEnd,
        group.label,
        row.label,
        row.code,
        group.kind,
        ...row.cells.map((c) => paiseToDecimalString(c.amountMinor)),
        paiseToDecimalString(row.totalMinor),
        row.totalCurrency ?? "INR",
      ]);
    }
    rows.push([
      data.monthYm,
      data.periodStart,
      data.periodEnd,
      group.label,
      `${group.label} total`,
      group.code,
      group.kind,
      ...group.groupCells.map((c) => paiseToDecimalString(c.amountMinor)),
      paiseToDecimalString(group.totalMinor),
      group.totalCurrency ?? "INR",
    ]);
  }

  rows.push([
    data.monthYm,
    data.periodStart,
    data.periodEnd,
    "Net proceeds",
    "Amazon-reported net proceeds",
    "NET_PROCEEDS",
    "net",
    ...data.netProceeds.cells.map((c) => paiseToDecimalString(c.amountMinor)),
    paiseToDecimalString(data.netProceeds.totalMinor),
    data.netProceeds.totalCurrency ?? "INR",
  ]);

  return toCsv(headers, rows);
}

/** Builds the category-wise financial report CSV for the currently filtered groups. */
export function buildCategoryReportCsv(
  monthYm: string,
  columns: readonly { accountType: string; label: string }[],
  groups: readonly SerializableBreakdownGroup[],
): string {
  const headers = [
    "Month",
    "Group",
    "Category",
    "Amazon Code",
    "Type",
    ...columns.map((c) => c.label),
    "Total",
    "Currency",
  ];

  const rows: string[][] = [];
  for (const group of groups) {
    if (group.rows.length === 0) {
      rows.push([
        monthYm,
        group.label,
        group.label,
        group.code,
        group.kind,
        ...group.groupCells.map((c) => paiseToDecimalString(c.amountMinor)),
        paiseToDecimalString(group.totalMinor),
        group.totalCurrency ?? "INR",
      ]);
      continue;
    }
    for (const row of group.rows) {
      rows.push([
        monthYm,
        group.label,
        row.label,
        row.code,
        group.kind,
        ...row.cells.map((c) => paiseToDecimalString(c.amountMinor)),
        paiseToDecimalString(row.totalMinor),
        row.totalCurrency ?? "INR",
      ]);
    }
  }

  return toCsv(headers, rows);
}

/** Builds the detailed balance breakdown CSV from actual fin_balances rows. */
export function buildBalanceBreakdownCsv(
  snapshotDate: string,
  table: BalanceBreakdownTableData,
): string {
  const headers = [
    "Snapshot Date",
    "Balance Type",
    "Amazon Code",
    ...table.columns.map((c) => c.label),
    "Total",
    "Currency",
  ];

  const rows = table.rows.map((row) => [
    snapshotDate,
    row.label,
    row.balanceType,
    ...row.cells.map((c) => paiseToDecimalString(c.amountMinor)),
    paiseToDecimalString(row.totalMinor),
    row.totalCurrency ?? "INR",
  ]);

  return toCsv(headers, rows);
}
