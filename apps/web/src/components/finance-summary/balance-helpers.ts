import type { StoredFinancialBalance } from "@amazonxbaj/db";
import type { MonthlyKpiValue } from "./summary-kpis";

export const BALANCE_TYPE_ORDER = [
  "TOTAL",
  "AVAILABLE",
  "RESERVED",
  "ACCOUNT_LEVEL_RESERVE",
  "DEFERRED",
] as const;

export const BALANCE_TYPE_META: Record<
  string,
  { label: string; depth: number; description: string; tooltip: string }
> = {
  TOTAL: {
    label: "Total account balance",
    depth: 0,
    description: "Combined Amazon account balance across available and reserved funds.",
    tooltip:
      "Amazon-reported TOTAL balance (AVAILABLE + RESERVED). Point-in-time snapshot across payment accounts; not a payout schedule.",
  },
  AVAILABLE: {
    label: "Available balance",
    depth: 1,
    description: "Funds currently eligible for settlement disbursement.",
    tooltip:
      "Amazon-reported AVAILABLE balance. Represents funds not currently held in reserve; actual bank payout timing is controlled by Amazon.",
  },
  RESERVED: {
    label: "Reserved balance",
    depth: 1,
    description: "Funds temporarily held by Amazon (includes deferred & account reserves).",
    tooltip:
      "Amazon-reported RESERVED balance. Already includes DEFERRED and ACCOUNT_LEVEL_RESERVE sub-balances—do not add Deferred on top of Reserved.",
  },
  ACCOUNT_LEVEL_RESERVE: {
    label: "Account-level reserve",
    depth: 2,
    description: "Reserve held at the seller account level.",
    tooltip:
      "Amazon-reported ACCOUNT_LEVEL_RESERVE (a sub-balance of RESERVED) held for claims, chargebacks, or account-level risk.",
  },
  DEFERRED: {
    label: "Deferred balance",
    depth: 2,
    description: "Recent order proceeds held until delivery/return maturity (part of Reserved).",
    tooltip:
      "Amazon-reported DEFERRED sub-balance under RESERVED. Held pending delivery or return-window maturity; already counted inside Reserved balance.",
  },
};

export const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  COD_FEES: "COD fees",
  ELECTRONIC_TRANSACTIONS: "Electronic transactions",
};

export function formatAccountTypeLabel(accountType: string): string {
  return ACCOUNT_TYPE_LABELS[accountType] ?? accountType;
}

export function formatBalanceTypeLabel(balanceType: string): string {
  return BALANCE_TYPE_META[balanceType]?.label ?? balanceType;
}

export interface BalanceOverview {
  total: MonthlyKpiValue;
  available: MonthlyKpiValue;
  reserved: MonthlyKpiValue;
  deferred: MonthlyKpiValue;
}

function sumBalanceTypeAcrossAccounts(
  balances: readonly StoredFinancialBalance[],
  balanceType: string,
): MonthlyKpiValue {
  if (balances.length === 0) {
    return { status: "unavailable", reason: "not_synced" };
  }
  const matching = balances.filter((b) => b.balanceType === balanceType);
  if (matching.length === 0) {
    return { status: "unavailable", reason: "not_reported" };
  }
  if (matching.some((b) => b.currency !== "INR")) {
    return { status: "unavailable", reason: "currency_mismatch" };
  }
  return {
    status: "available",
    amountMinor: matching.reduce((sum, b) => sum + b.amountMinor, 0n),
    currency: "INR",
  };
}

/**
 * Computes the four seller-facing balance overview figures by summing each Amazon balanceType
 * horizontally across account types only. Never adds DEFERRED to RESERVED or AVAILABLE to TOTAL.
 */
export function computeBalanceOverview(
  balances: readonly StoredFinancialBalance[],
): BalanceOverview {
  return {
    total: sumBalanceTypeAcrossAccounts(balances, "TOTAL"),
    available: sumBalanceTypeAcrossAccounts(balances, "AVAILABLE"),
    reserved: sumBalanceTypeAcrossAccounts(balances, "RESERVED"),
    deferred: sumBalanceTypeAcrossAccounts(balances, "DEFERRED"),
  };
}

export interface BalanceBreakdownRow {
  balanceType: string;
  label: string;
  depth: number;
  cells: { accountType: string; amountMinor: bigint | null; currency: string | null }[];
  totalMinor: bigint | null;
  totalCurrency: string | null;
}

export interface BalanceBreakdownTableData {
  columns: { accountType: string; label: string }[];
  rows: BalanceBreakdownRow[];
}

/**
 * Builds the detailed balance breakdown matrix with COD_FEES and ELECTRONIC_TRANSACTIONS columns
 * (plus any additional account types returned by Amazon) and a horizontal Total column per row.
 */
export function buildBalanceBreakdownTable(
  balances: readonly StoredFinancialBalance[],
): BalanceBreakdownTableData {
  const presentAccountTypes = [...new Set(balances.map((b) => b.accountType))];
  const columnKeys: string[] = ["COD_FEES", "ELECTRONIC_TRANSACTIONS"];
  for (const accountType of presentAccountTypes) {
    if (!columnKeys.includes(accountType)) {
      columnKeys.push(accountType);
    }
  }
  const columns = columnKeys.map((accountType) => ({
    accountType,
    label: formatAccountTypeLabel(accountType),
  }));

  const presentBalanceTypes = [...new Set(balances.map((b) => b.balanceType))];
  const orderedTypes: string[] = [...BALANCE_TYPE_ORDER];
  for (const balanceType of presentBalanceTypes) {
    if (!orderedTypes.includes(balanceType)) {
      orderedTypes.push(balanceType);
    }
  }

  const rows: BalanceBreakdownRow[] = orderedTypes
    .filter((balanceType) => {
      // Always show the 5 standard Amazon classifications when any balance exists, plus any extras.
      return (
        BALANCE_TYPE_ORDER.includes(balanceType as (typeof BALANCE_TYPE_ORDER)[number]) ||
        presentBalanceTypes.includes(balanceType)
      );
    })
    .map((balanceType) => {
      const meta = BALANCE_TYPE_META[balanceType];
      const firstMatch = balances.find((b) => b.balanceType === balanceType);
      const depth = meta?.depth ?? firstMatch?.depth ?? 0;
      const cells = columns.map((col) => {
        const match = balances.find(
          (b) => b.accountType === col.accountType && b.balanceType === balanceType,
        );
        return {
          accountType: col.accountType,
          amountMinor: match ? match.amountMinor : null,
          currency: match ? match.currency : null,
        };
      });

      const presentCells = cells.filter(
        (c): c is { accountType: string; amountMinor: bigint; currency: string } =>
          c.amountMinor !== null && c.currency !== null,
      );
      const allInr = presentCells.length > 0 && presentCells.every((c) => c.currency === "INR");

      return {
        balanceType,
        label: formatBalanceTypeLabel(balanceType),
        depth,
        cells,
        totalMinor: allInr ? presentCells.reduce((sum, c) => sum + c.amountMinor, 0n) : null,
        totalCurrency: allInr ? "INR" : null,
      };
    });

  return { columns, rows };
}
