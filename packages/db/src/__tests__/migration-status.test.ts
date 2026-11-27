import { afterEach, beforeEach, describe, expect, it } from "vitest";
import journal from "../../drizzle/meta/_journal.json" with { type: "json" };
import { assertNoPendingMigrations, getMigrationStatus, PendingMigrationsError } from "../index.ts";
import { createTestDatabase, type TestDatabase } from "../testing.ts";

const ALL_TAGS = journal.entries.map((entry) => entry.tag);
const LATEST = journal.entries.at(-1);

describe("migration status", () => {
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

  function database(): TestDatabase {
    if (!testDb) throw new Error("test database not created");
    return testDb;
  }

  it("reports a fully migrated database as up to date", async () => {
    const { connectionString } = database();
    expect(await getMigrationStatus(connectionString)).toEqual({ applied: ALL_TAGS, pending: [] });
    await expect(assertNoPendingMigrations(connectionString)).resolves.toBeUndefined();
  });

  it("lists the latest migration as pending when the database is one behind", async () => {
    const { connectionString, pool } = database();
    if (!LATEST) throw new Error("journal has no migrations");
    await pool.query("DELETE FROM drizzle.__drizzle_migrations WHERE created_at = $1", [
      String(LATEST.when),
    ]);

    expect((await getMigrationStatus(connectionString)).pending).toEqual([LATEST.tag]);
    const failure = assertNoPendingMigrations(connectionString);
    await expect(failure).rejects.toBeInstanceOf(PendingMigrationsError);
    await expect(failure).rejects.toThrow(/pnpm db:migrate/);
  });

  it("treats a database with no migration table as missing every migration", async () => {
    const { connectionString, pool } = database();
    await pool.query("DROP SCHEMA drizzle CASCADE");
    expect(await getMigrationStatus(connectionString)).toEqual({ applied: [], pending: ALL_TAGS });
  });

  it("rejects when the database cannot be reached", async () => {
    await expect(
      getMigrationStatus("postgresql://postgres:postgres@127.0.0.1:1/missing"),
    ).rejects.toThrow();
  });
});
