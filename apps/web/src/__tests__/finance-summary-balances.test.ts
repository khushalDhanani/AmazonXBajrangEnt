import type { StoredFinancialBalance } from "@amazonxbaj/db";
import { describe, expect, it } from "vitest";
import {
  buildBalanceBreakdownTable,
  computeBalanceOverview,
} from "../components/finance-summary/balance-helpers";

function makeBalance(overrides: Partial<StoredFinancialBalance> = {}): StoredFinancialBalance {
  return {
    marketplaceId: "A21TJRUUN4KGV",
    accountType: "COD_FEES",
    snapshotDate: "2026-12-01",
    path: "TOTAL",
    balanceType: "TOTAL",
    depth: 0,
    amountMinor: 100000n,
    currency: "INR",
    lastUpdatedTime: "2026-12-01T09:30:00",
    fetchedAt: new Date("2026-12-01T04:00:00.000Z"),
    ...overrides,
  };
}

describe("computeBalanceOverview", () => {
  it("returns not_synced when balances are empty", () => {
    expect(computeBalanceOverview([])).toEqual({
      total: { status: "unavailable", reason: "not_synced" },
      available: { status: "unavailable", reason: "not_synced" },
      reserved: { status: "unavailable", reason: "not_synced" },
      deferred: { status: "unavailable", reason: "not_synced" },
    });
  });

  it("sums each balanceType horizontally across COD_FEES and ELECTRONIC_TRANSACTIONS without adding DEFERRED to RESERVED", () => {
    const balances: StoredFinancialBalance[] = [
      makeBalance({
        accountType: "COD_FEES",
        path: "TOTAL",
        balanceType: "TOTAL",
        depth: 0,
        amountMinor: 50000n,
      }),
      makeBalance({
        accountType: "COD_FEES",
        path: "TOTAL/AVAILABLE",
        balanceType: "AVAILABLE",
        depth: 1,
        amountMinor: 40000n,
      }),
      makeBalance({
        accountType: "COD_FEES",
        path: "TOTAL/RESERVED",
        balanceType: "RESERVED",
        depth: 1,
        amountMinor: 10000n,
      }),
      makeBalance({
        accountType: "COD_FEES",
        path: "TOTAL/RESERVED/DEFERRED",
        balanceType: "DEFERRED",
        depth: 2,
        amountMinor: 8000n,
      }),
      makeBalance({
        accountType: "COD_FEES",
        path: "TOTAL/RESERVED/ACCOUNT_LEVEL_RESERVE",
        balanceType: "ACCOUNT_LEVEL_RESERVE",
        depth: 2,
        amountMinor: 2000n,
      }),

      makeBalance({
        accountType: "ELECTRONIC_TRANSACTIONS",
        path: "TOTAL",
        balanceType: "TOTAL",
        depth: 0,
        amountMinor: 75075n,
      }),
      makeBalance({
        accountType: "ELECTRONIC_TRANSACTIONS",
        path: "TOTAL/AVAILABLE",
        balanceType: "AVAILABLE",
        depth: 1,
        amountMinor: 60050n,
      }),
      makeBalance({
        accountType: "ELECTRONIC_TRANSACTIONS",
        path: "TOTAL/RESERVED",
        balanceType: "RESERVED",
        depth: 1,
        amountMinor: 15025n,
      }),
      makeBalance({
        accountType: "ELECTRONIC_TRANSACTIONS",
        path: "TOTAL/RESERVED/DEFERRED",
        balanceType: "DEFERRED",
        depth: 2,
        amountMinor: 12025n,
      }),
      makeBalance({
        accountType: "ELECTRONIC_TRANSACTIONS",
        path: "TOTAL/RESERVED/ACCOUNT_LEVEL_RESERVE",
        balanceType: "ACCOUNT_LEVEL_RESERVE",
        depth: 2,
        amountMinor: 3000n,
      }),
    ];

    expect(computeBalanceOverview(balances)).toEqual({
      total: { status: "available", amountMinor: 125075n, currency: "INR" },
      available: { status: "available", amountMinor: 100050n, currency: "INR" },
      reserved: { status: "available", amountMinor: 25025n, currency: "INR" },
      deferred: { status: "available", amountMinor: 20025n, currency: "INR" },
    });
  });

  it("marks missing balanceTypes as not_reported rather than zero", () => {
    const balances = [
      makeBalance({ path: "TOTAL", balanceType: "TOTAL", depth: 0, amountMinor: 10000n }),
    ];
    const overview = computeBalanceOverview(balances);
    expect(overview.total).toEqual({ status: "available", amountMinor: 10000n, currency: "INR" });
    expect(overview.deferred).toEqual({ status: "unavailable", reason: "not_reported" });
  });

  it("rejects non-INR currencies with currency_mismatch", () => {
    const balances = [
      makeBalance({
        path: "TOTAL",
        balanceType: "TOTAL",
        depth: 0,
        amountMinor: 10000n,
        currency: "USD",
      }),
    ];
    expect(computeBalanceOverview(balances).total).toEqual({
      status: "unavailable",
      reason: "currency_mismatch",
    });
  });
});

describe("buildBalanceBreakdownTable", () => {
  it("always includes COD_FEES and ELECTRONIC_TRANSACTIONS columns and keeps missing cells null", () => {
    const balances: StoredFinancialBalance[] = [
      makeBalance({
        accountType: "COD_FEES",
        path: "TOTAL",
        balanceType: "TOTAL",
        depth: 0,
        amountMinor: 50000n,
      }),
      makeBalance({
        accountType: "COD_FEES",
        path: "TOTAL/AVAILABLE",
        balanceType: "AVAILABLE",
        depth: 1,
        amountMinor: 50000n,
      }),
    ];

    const table = buildBalanceBreakdownTable(balances);
    expect(table.columns).toEqual([
      { accountType: "COD_FEES", label: "COD fees" },
      { accountType: "ELECTRONIC_TRANSACTIONS", label: "Electronic transactions" },
    ]);
    expect(table.rows.map((r) => r.label)).toEqual([
      "Total account balance",
      "Available balance",
      "Reserved balance",
      "Account-level reserve",
      "Deferred balance",
    ]);

    const totalRow = table.rows[0];
    expect(totalRow?.cells).toEqual([
      { accountType: "COD_FEES", amountMinor: 50000n, currency: "INR" },
      { accountType: "ELECTRONIC_TRANSACTIONS", amountMinor: null, currency: null },
    ]);
    expect(totalRow?.totalMinor).toBe(50000n);

    const reservedRow = table.rows[2];
    expect(reservedRow?.totalMinor).toBeNull();
  });
});
