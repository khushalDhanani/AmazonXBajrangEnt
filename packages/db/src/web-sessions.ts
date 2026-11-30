import { and, eq, gt, isNotNull, isNull, lt, or } from "drizzle-orm";
import type { Database } from "./db.ts";
import { webSessions } from "./schema.ts";

/** Starts a web session; the returned ID goes into the signed session cookie. */
export async function createWebSession(
  db: Database,
  input: { username: string; expiresAt: Date },
): Promise<string> {
  const [row] = await db
    .insert(webSessions)
    .values({ username: input.username, expiresAt: input.expiresAt })
    .returning({ id: webSessions.id });
  if (!row) throw new Error("Failed to create a web session");
  return row.id;
}

/** True while the session exists, belongs to `username`, has not expired and was not revoked. */
export async function isWebSessionActive(
  db: Database,
  input: { id: string; username: string; now?: Date },
): Promise<boolean> {
  const [row] = await db
    .select({ id: webSessions.id })
    .from(webSessions)
    .where(
      and(
        eq(webSessions.id, input.id),
        eq(webSessions.username, input.username),
        isNull(webSessions.revokedAt),
        gt(webSessions.expiresAt, input.now ?? new Date()),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** Revokes a session (logout), so its cookie stops working even before it expires. */
export async function revokeWebSession(
  db: Database,
  input: { id: string; username: string },
): Promise<void> {
  await db
    .update(webSessions)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(webSessions.id, input.id),
        eq(webSessions.username, input.username),
        isNull(webSessions.revokedAt),
      ),
    );
}

/** Deletes sessions that expired or were revoked before `now`; they can never be used again. */
export async function pruneWebSessions(db: Database, now: Date = new Date()): Promise<number> {
  const deleted = await db
    .delete(webSessions)
    .where(or(lt(webSessions.expiresAt, now), isNotNull(webSessions.revokedAt)))
    .returning({ id: webSessions.id });
  return deleted.length;
}
