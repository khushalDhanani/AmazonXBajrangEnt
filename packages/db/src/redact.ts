import { createHash } from "node:crypto";
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import type { Database } from "./db.ts";
import { rawPayloads } from "./schema.ts";

export const DEFAULT_RAW_PAYLOAD_RETENTION_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

const PII_KEYS = new Set(["buyer", "recipient"]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

/**
 * Recursively clones a payload while removing "buyer" and "recipient" keys at any depth.
 */
export function redactPii<T>(payload: T): T {
  if (Array.isArray(payload)) {
    return payload.map((item) => redactPii(item)) as unknown as T;
  }

  if (isPlainObject(payload)) {
    const cleaned: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(payload)) {
      if (PII_KEYS.has(key.toLowerCase())) {
        continue;
      }
      cleaned[key] = redactPii(value);
    }
    return cleaned as T;
  }

  return payload;
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort();
    const entries = keys
      .filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

export interface SaveRawPayloadInput {
  sellerAccountId: string;
  source: string;
  externalId: string;
  requestId?: string | null;
  payload: unknown;
  fetchedAt?: Date;
}

export interface SaveRawPayloadResult {
  inserted: boolean;
  payloadHash: string;
  id?: string;
}

/**
 * Redacts PII keys, computes a SHA-256 payload hash, and inserts raw payloads idempotently.
 * When an identical payload hash is fetched again (for example after reverting A -> B -> A),
 * `fetchedAt`, `updatedAt`, and non-empty `requestId` are updated while `inserted` stays false.
 */
export async function saveRawPayload(
  db: Database,
  input: SaveRawPayloadInput,
): Promise<SaveRawPayloadResult> {
  const sanitized = redactPii(input.payload);
  const serialized = canonicalJson(sanitized);
  const payloadHash = createHash("sha256").update(serialized, "utf8").digest("hex");
  const fetchedAt = input.fetchedAt ?? new Date();
  const now = new Date();

  const rows = await db
    .insert(rawPayloads)
    .values({
      sellerAccountId: input.sellerAccountId,
      source: input.source,
      externalId: input.externalId,
      requestId: input.requestId ?? null,
      payload: sanitized,
      payloadHash,
      fetchedAt,
    })
    .onConflictDoNothing({
      target: [
        rawPayloads.sellerAccountId,
        rawPayloads.source,
        rawPayloads.externalId,
        rawPayloads.payloadHash,
      ],
    })
    .returning({ id: rawPayloads.id });

  const insertedRow = rows[0];
  if (insertedRow) {
    return { inserted: true, payloadHash, id: insertedRow.id };
  }

  const [updatedRow] = await db
    .update(rawPayloads)
    .set({
      fetchedAt,
      updatedAt: now,
      ...(input.requestId !== undefined && input.requestId !== null
        ? { requestId: input.requestId }
        : {}),
    })
    .where(
      and(
        eq(rawPayloads.sellerAccountId, input.sellerAccountId),
        eq(rawPayloads.source, input.source),
        eq(rawPayloads.externalId, input.externalId),
        eq(rawPayloads.payloadHash, payloadHash),
      ),
    )
    .returning({ id: rawPayloads.id });

  return {
    inserted: false,
    payloadHash,
    ...(updatedRow ? { id: updatedRow.id } : {}),
  };
}

export interface PruneRawPayloadsOptions {
  /** Number of days to keep superseded historical versions (defaults to 90). */
  retentionDays?: number;
  now?: Date;
}

/**
 * Deletes superseded raw_payloads rows older than `retentionDays`, while always keeping:
 * - the newest version per (seller_account_id, source, external_id), and
 * - all `returns_report_*` rows (which back `returns:backfill` and unmapped MFN returns).
 */
export async function pruneSupersededRawPayloads(
  db: Database,
  options: PruneRawPayloadsOptions = {},
): Promise<number> {
  const retentionDays = options.retentionDays ?? DEFAULT_RAW_PAYLOAD_RETENTION_DAYS;
  if (!Number.isInteger(retentionDays) || retentionDays < 1) {
    throw new Error("retentionDays must be a positive integer");
  }
  const cutoff = new Date((options.now ?? new Date()).getTime() - retentionDays * DAY_MS);

  const ranked = db
    .select({
      id: rawPayloads.id,
      fetchedAt: rawPayloads.fetchedAt,
      source: rawPayloads.source,
      rn: sql<number>`row_number() over (
        partition by ${rawPayloads.sellerAccountId}, ${rawPayloads.source}, ${rawPayloads.externalId}
        order by ${rawPayloads.fetchedAt} desc, ${rawPayloads.updatedAt} desc, ${rawPayloads.id} desc
      )`.as("rn"),
    })
    .from(rawPayloads)
    .as("ranked");

  const staleIds = db
    .select({ id: ranked.id })
    .from(ranked)
    .where(
      and(
        sql`${ranked.rn} > 1`,
        lt(ranked.fetchedAt, cutoff),
        sql`left(${ranked.source}, 15) <> 'returns_report_'`,
      ),
    );

  const deleted = await db
    .delete(rawPayloads)
    .where(inArray(rawPayloads.id, staleIds))
    .returning({ id: rawPayloads.id });

  return deleted.length;
}
