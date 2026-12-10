import type { StoredFinancialSummary } from "@amazonxbaj/db";
import { ACCOUNT_TYPE_LABELS, formatAccountTypeLabel } from "./balance-helpers";

export type BreakdownGroupKind = "income" | "deduction" | "adjustment";

const GROUP_META: Record<string, { label: string; kind: BreakdownGroupKind; order: number }> = {
  EARNINGS: { label: "Earnings", kind: "income", order: 1 },
  AMAZON_SERVICE_CHARGES_AND_FEES: {
    label: "Amazon charges",
    kind: "deduction",
    order: 2,
  },
  ADJUSTMENTS: { label: "Adjustments", kind: "adjustment", order: 3 },
  DEDUCTIONS: { label: "Deductions and withholdings", kind: "deduction", order: 4 },
  WITHHOLDINGS: { label: "Deductions and withholdings", kind: "deduction", order: 5 },
  DEDUCTIONS_AND_WITHHOLDINGS: {
    label: "Deductions and withholdings",
    kind: "deduction",
    order: 6,
  },
};

const LINE_LABELS: Record<string, string> = {
  SALES: "Sales",
  PRODUCT_TAX: "Product taxes",
  PROMOTIONAL_REBATES: "Promotional rebates",
  AMAZON_FEES: "Amazon fees",
  ADVERTISING: "Advertising",
  OTHER_SERVICE_CHARGES: "Other service charges",
  REIMBURSEMENTS: "Reimbursements",
  TCS: "TCS",
};

function titleCaseCode(code: string): string {
  return code
    .toLowerCase()
    .split("_")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export function formatBreakdownLabel(code: string): string {
  return GROUP_META[code]?.label ?? LINE_LABELS[code] ?? titleCaseCode(code);
}

export interface BreakdownCell {
  accountType: string;
  amountMinor: bigint | null;
  currency: string | null;
}

export interface BreakdownChildRow {
  path: string;
  code: string;
  label: string;
  depth: number;
  cells: BreakdownCell[];
  totalMinor: bigint | null;
  totalCurrency: string | null;
}

export interface BreakdownGroup {
  path: string;
  code: string;
  label: string;
  kind: BreakdownGroupKind;
  groupCells: BreakdownCell[];
  totalMinor: bigint | null;
  totalCurrency: string | null;
  rows: BreakdownChildRow[];
}

export interface SummaryBreakdownData {
  columns: { accountType: string; label: string }[];
  groups: BreakdownGroup[];
  netProceeds: {
    cells: BreakdownCell[];
    totalMinor: bigint | null;
    totalCurrency: string | null;
  };
}

function sumInrCells(cells: readonly BreakdownCell[]): {
  totalMinor: bigint | null;
  totalCurrency: string | null;
} {
  const present = cells.filter(
    (c): c is { accountType: string; amountMinor: bigint; currency: string } =>
      c.amountMinor !== null && c.currency !== null,
  );
  if (present.length === 0 || present.some((c) => c.currency !== "INR")) {
    return { totalMinor: null, totalCurrency: null };
  }
  return {
    totalMinor: present.reduce((sum, c) => sum + c.amountMinor, 0n),
    totalCurrency: "INR",
  };
}

/**
 * Groups Amazon's monthly summary breakdown tree by top-level (depth-0) category using only the
 * categories actually returned by the API. Group totals come directly from depth-0 API lines so
 * they reconcile 1:1 with Amazon's response.
 */
export function buildSummaryBreakdownGroups(
  summaries: readonly StoredFinancialSummary[],
): SummaryBreakdownData {
  const presentAccountTypes = summaries.map((s) => s.accountType);
  const columnKeys = Object.keys(ACCOUNT_TYPE_LABELS).filter((key) =>
    presentAccountTypes.includes(key),
  );
  for (const accountType of presentAccountTypes) {
    if (!columnKeys.includes(accountType)) {
      columnKeys.push(accountType);
    }
  }
  const columns = columnKeys.map((accountType) => ({
    accountType,
    label: formatAccountTypeLabel(accountType),
  }));

  const summaryByAccount = new Map(summaries.map((s) => [s.accountType, s]));
  const allLines = new Map<string, { breakdownType: string; depth: number }>();
  for (const summary of summaries) {
    for (const line of summary.lines) {
      allLines.set(line.path, { breakdownType: line.breakdownType, depth: line.depth });
    }
  }

  const topPaths = [...allLines.entries()]
    .filter(([, info]) => info.depth === 0)
    .map(([path]) => path)
    .sort((a, b) => {
      const orderA = GROUP_META[a]?.order ?? 99;
      const orderB = GROUP_META[b]?.order ?? 99;
      if (orderA !== orderB) return orderA - orderB;
      return a.localeCompare(b);
    });

  const groups: BreakdownGroup[] = topPaths.map((groupPath) => {
    const info = allLines.get(groupPath);
    const code = info?.breakdownType ?? groupPath;
    const meta = GROUP_META[code];

    const groupCells: BreakdownCell[] = columns.map((col) => {
      const line = summaryByAccount.get(col.accountType)?.lines.find((l) => l.path === groupPath);
      return {
        accountType: col.accountType,
        amountMinor: line ? line.amountMinor : null,
        currency: line ? line.currency : null,
      };
    });
    const groupTotal = sumInrCells(groupCells);

    const childPaths = [...allLines.keys()].filter((p) => p.startsWith(`${groupPath}/`)).sort();

    const rows: BreakdownChildRow[] = childPaths.map((childPath) => {
      const childInfo = allLines.get(childPath);
      const childCode = childInfo?.breakdownType ?? childPath;
      const cells: BreakdownCell[] = columns.map((col) => {
        const line = summaryByAccount.get(col.accountType)?.lines.find((l) => l.path === childPath);
        return {
          accountType: col.accountType,
          amountMinor: line ? line.amountMinor : null,
          currency: line ? line.currency : null,
        };
      });
      const rowTotal = sumInrCells(cells);
      return {
        path: childPath,
        code: childCode,
        label: formatBreakdownLabel(childCode),
        depth: childInfo?.depth ?? 1,
        cells,
        ...rowTotal,
      };
    });

    return {
      path: groupPath,
      code,
      label: formatBreakdownLabel(code),
      kind:
        meta?.kind ??
        (groupTotal.totalMinor !== null && groupTotal.totalMinor < 0n ? "deduction" : "adjustment"),
      groupCells,
      ...groupTotal,
      rows,
    };
  });

  const netCells: BreakdownCell[] = columns.map((col) => {
    const summary = summaryByAccount.get(col.accountType);
    return {
      accountType: col.accountType,
      amountMinor: summary ? summary.netProceedsMinor : null,
      currency: summary ? summary.currency : null,
    };
  });

  return {
    columns,
    groups,
    netProceeds: {
      cells: netCells,
      ...sumInrCells(netCells),
    },
  };
}
