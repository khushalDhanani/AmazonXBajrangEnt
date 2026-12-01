import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createWebSession,
  isWebSessionActive,
  pruneWebSessions,
  revokeWebSession,
} from "../index.ts";
import { createTestDatabase, type TestDatabase } from "../testing.ts";

describe("web sessions", () => {
  let testDb: TestDatabase | null = null;
  let skipReason: string | null = null;

  beforeAll(async () => {
    try {
      testDb = await createTestDatabase();
    } catch (error) {
      skipReason = error instanceof Error ? error.message : String(error);
    }
  });

  afterAll(async () => {
    await testDb?.drop();
  });

  it("is active until revoked or expired, and only for its own username", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason ?? "PostgreSQL unreachable");
    const { db } = testDb;
    const now = new Date("2026-11-28T10:00:00.000Z");
    const expiresAt = new Date("2026-11-29T10:00:00.000Z");
    const id = await createWebSession(db, { username: "operator", expiresAt });

    expect(await isWebSessionActive(db, { id, username: "operator", now })).toBe(true);
    expect(await isWebSessionActive(db, { id, username: "someone", now })).toBe(false);
    expect(await isWebSessionActive(db, { id, username: "operator", now: expiresAt })).toBe(false);

    // Another username cannot revoke it; logout by its owner does.
    await revokeWebSession(db, { id, username: "someone" });
    expect(await isWebSessionActive(db, { id, username: "operator", now })).toBe(true);
    await revokeWebSession(db, { id, username: "operator" });
    expect(await isWebSessionActive(db, { id, username: "operator", now })).toBe(false);

    // Pruning removes revoked and expired sessions, and keeps live ones.
    const live = await createWebSession(db, { username: "operator", expiresAt });
    await createWebSession(db, {
      username: "operator",
      expiresAt: new Date("2026-11-27T00:00:00Z"),
    });
    expect(await pruneWebSessions(db, now)).toBe(2);
    expect(await isWebSessionActive(db, { id: live, username: "operator", now })).toBe(true);
  });
});
