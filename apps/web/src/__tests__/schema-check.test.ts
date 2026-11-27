import { createTestDatabase, type TestDatabase } from "@amazonxbaj/db/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkDatabaseSchema } from "../server/schema-check";

const UNREACHABLE = "postgresql://postgres:postgres@127.0.0.1:1/missing";

function recorder() {
  const warnings: string[] = [];
  return { warnings, log: { warn: (message: string) => warnings.push(message) } };
}

describe("checkDatabaseSchema (server start-up)", () => {
  let testDb: TestDatabase | null = null;

  beforeEach(async (ctx) => {
    try {
      testDb = await createTestDatabase();
    } catch (error: unknown) {
      ctx.skip(
        `PostgreSQL unreachable (${error instanceof Error ? error.message : String(error)})`,
      );
    }
  });

  afterEach(async () => {
    await testDb?.drop();
    testDb = null;
  });

  it("starts quietly when the schema is up to date", async () => {
    const { warnings, log } = recorder();
    await expect(
      checkDatabaseSchema(testDb?.connectionString, undefined, log),
    ).resolves.toBeUndefined();
    expect(warnings).toEqual([]);
  });

  it("refuses to start when the database is missing a migration", async () => {
    if (!testDb) throw new Error("no test database");
    await testDb.pool.query(
      "DELETE FROM drizzle.__drizzle_migrations WHERE id = (SELECT max(id) FROM drizzle.__drizzle_migrations)",
    );
    await expect(checkDatabaseSchema(testDb.connectionString, undefined)).rejects.toThrow(
      /migration\(s\) pending.*pnpm db:migrate/,
    );
  });

  it("only warns when the database is unreachable or not configured", async () => {
    const { warnings, log } = recorder();
    await expect(checkDatabaseSchema(UNREACHABLE, undefined, log)).resolves.toBeUndefined();
    await expect(checkDatabaseSchema(undefined, undefined, log)).resolves.toBeUndefined();
    expect(warnings).toHaveLength(2);
  });

  it("skips the check during `next build`", async () => {
    const { warnings, log } = recorder();
    await expect(
      checkDatabaseSchema(UNREACHABLE, "phase-production-build", log),
    ).resolves.toBeUndefined();
    expect(warnings).toEqual([]);
  });
});
