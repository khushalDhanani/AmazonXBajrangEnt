import type { Database } from "@amazonxbaj/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { listSellerAccounts } = vi.hoisted(() => ({ listSellerAccounts: vi.fn() }));
vi.mock("@amazonxbaj/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@amazonxbaj/db")>()),
  listSellerAccounts: (...args: unknown[]) => listSellerAccounts(...args),
}));

const { safeResolveSellerAccounts } = await import("../server/session");

const db = {} as Database;
const session = { username: "operator", sid: "sid", exp: 0 };
const failingQuery = (code: string) =>
  new Error("Failed query", { cause: Object.assign(new Error("x"), { code }) });

describe("safeResolveSellerAccounts", () => {
  beforeEach(() => {
    listSellerAccounts.mockReset();
  });

  it("returns an empty context when the database is unreachable", async () => {
    listSellerAccounts.mockRejectedValue(failingQuery("ECONNREFUSED"));
    await expect(safeResolveSellerAccounts(db, session)).resolves.toEqual({
      accounts: [],
      activeAccount: null,
    });
  });

  it("throws any other error instead of hiding it as 'no accounts'", async () => {
    const error = failingQuery("42P01");
    listSellerAccounts.mockRejectedValue(error);
    await expect(safeResolveSellerAccounts(db, session)).rejects.toBe(error);
  });
});
