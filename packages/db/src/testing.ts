import { randomBytes } from "node:crypto";
import { Pool } from "pg";
import { createDb, type Database } from "./db.ts";
import { runMigrations } from "./migrate.ts";

const DEFAULT_TEST_BASE_URL = "postgresql://postgres:postgres@localhost:5433/seller_dashboard";

export interface TestDatabase {
  db: Database;
  pool: Pool;
  connectionString: string;
  /** Closes the pool and drops the temporary database. */
  drop(): Promise<void>;
}

/**
 * Creates a uniquely named, fully migrated temporary PostgreSQL database for tests.
 * Throws if PostgreSQL is unreachable so callers can decide to skip.
 */
export async function createTestDatabase(
  baseUrl: string = process.env.DATABASE_URL ?? DEFAULT_TEST_BASE_URL,
): Promise<TestDatabase> {
  const dbName = `amazonxbaj_test_${Date.now()}_${process.pid}_${randomBytes(4).toString("hex")}`;

  const adminUrl = new URL(baseUrl);
  adminUrl.pathname = "/postgres";
  const testUrl = new URL(baseUrl);
  testUrl.pathname = `/${dbName}`;
  const connectionString = testUrl.toString();

  const adminPool = new Pool({
    connectionString: adminUrl.toString(),
    connectionTimeoutMillis: 2000,
  });
  try {
    await adminPool.query(`CREATE DATABASE "${dbName}"`);
  } finally {
    await adminPool.end();
  }

  async function dropDatabase(): Promise<void> {
    const dropPool = new Pool({ connectionString: adminUrl.toString() });
    try {
      await dropPool.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    } finally {
      await dropPool.end();
    }
  }

  try {
    await runMigrations(connectionString);
  } catch (error: unknown) {
    await dropDatabase();
    throw error;
  }

  const { db, pool } = createDb(connectionString);

  return {
    db,
    pool,
    connectionString,
    async drop() {
      await pool.end();
      await dropDatabase();
    },
  };
}
