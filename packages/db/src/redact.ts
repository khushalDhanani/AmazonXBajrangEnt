import { createHash } from "node:crypto";
import { and, inArray, lt, sql } from "drizzle-orm";
import type { Database } from "./db.ts";
import { rawPayloads } from "./schema.ts";

export const DEFAULT_RAW_PAYLOAD_RETENTION_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
const RAW_PAYLOAD_BATCH_SIZE = 500;

type DbExecutor = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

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

/** JSON with object keys sorted, so equal content always gives the same text and hash. */
export function canonicalJson(value: unknown): string {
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

function rawPayloadDedupKey(
  sellerAccountId: string,
  source: string,
  externalId: string,
  payloadHash: string,
): string {
  return JSON.stringify([sellerAccountId, source, externalId, payloadHash]);
}

interface PreparedRawPayload {
  key: string;
  sellerAccountId: string;
  source: string;
  externalId: string;
  requestId: string | null;
  payload: unknown;
  payloadHash: string;
  fetchedAt: Date;
}

/**
 * Batch variant of `saveRawPayload`: redacts PII, computes SHA-256 payload hashes, deduplicates
 * within the batch, and runs chunked multi-row `INSERT ... ON CONFLICT DO NOTHING` plus a single
 * batch `UPDATE` per chunk for any colliding hashes (updating `fetchedAt`, `updatedAt`, and
 * non-empty `requestId` while reporting `inserted: false`).
 */
export async function saveRawPayloads(
  executor: DbExecutor,
  inputs: readonly SaveRawPayloadInput[],
): Promise<SaveRawPayloadResult[]> {
  if (inputs.length === 0) return [];
  const now = new Date();

  const preparedByInput: PreparedRawPayload[] = inputs.map((input) => {
    const sanitized = redactPii(input.payload);
    const serialized = canonicalJson(sanitized);
    const payloadHash = createHash("sha256").update(serialized, "utf8").digest("hex");
    return {
      key: rawPayloadDedupKey(input.sellerAccountId, input.source, input.externalId, payloadHash),
      sellerAccountId: input.sellerAccountId,
      source: input.source,
      externalId: input.externalId,
      requestId: input.requestId ?? null,
      payload: sanitized,
      payloadHash,
      fetchedAt: input.fetchedAt ?? now,
    };
  });

  const uniqueMap = new Map<string, PreparedRawPayload>();
  for (const item of preparedByInput) {
    const existing = uniqueMap.get(item.key);
    if (!existing) {
      uniqueMap.set(item.key, { ...item });
    } else {
      if (item.fetchedAt.getTime() >= existing.fetchedAt.getTime()) {
        existing.fetchedAt = item.fetchedAt;
      }
      if (item.requestId !== null) {
        existing.requestId = item.requestId;
      }
    }
  }

  // A fixed insert order keeps concurrent batches from deadlocking on the unique index.
  const uniqueEntries = [...uniqueMap.values()].sort((x, y) =>
    x.key < y.key ? -1 : x.key > y.key ? 1 : 0,
  );
  const resultByKey = new Map<string, SaveRawPayloadResult>();

  for (let i = 0; i < uniqueEntries.length; i += RAW_PAYLOAD_BATCH_SIZE) {
    const chunk = uniqueEntries.slice(i, i + RAW_PAYLOAD_BATCH_SIZE);
    const insertedRows = await executor
      .insert(rawPayloads)
      .values(
        chunk.map((entry) => ({
          sellerAccountId: entry.sellerAccountId,
          source: entry.source,
          externalId: entry.externalId,
          requestId: entry.requestId,
          payload: entry.payload,
          payloadHash: entry.payloadHash,
          fetchedAt: entry.fetchedAt,
        })),
      )
      .onConflictDoNothing({
        target: [
          rawPayloads.sellerAccountId,
          rawPayloads.source,
          rawPayloads.externalId,
          rawPayloads.payloadHash,
        ],
      })
      .returning({
        id: rawPayloads.id,
        sellerAccountId: rawPayloads.sellerAccountId,
        source: rawPayloads.source,
        externalId: rawPayloads.externalId,
        payloadHash: rawPayloads.payloadHash,
      });

    for (const row of insertedRows) {
      const key = rawPayloadDedupKey(
        row.sellerAccountId,
        row.source,
        row.externalId,
        row.payloadHash,
      );
      resultByKey.set(key, { inserted: true, payloadHash: row.payloadHash, id: row.id });
    }

    const collided = chunk.filter((entry) => !resultByKey.has(entry.key));
    if (collided.length > 0) {
      const valuesList = sql.join(
        collided.map(
          (entry) =>
            sql`(${entry.sellerAccountId}::uuid, ${entry.source}::text, ${entry.externalId}::text, ${entry.payloadHash}::text, ${entry.fetchedAt.toISOString()}::timestamptz, ${now.toISOString()}::timestamptz, ${entry.requestId}::text)`,
        ),
        sql`, `,
      );
      const updated = await executor.execute<{
        id: string;
        seller_account_id: string;
        source: string;
        external_id: string;
        payload_hash: string;
      }>(sql`
        UPDATE ${rawPayloads} AS "r"
        SET
          "fetched_at" = "v"."fetched_at",
          "updated_at" = "v"."updated_at",
          "request_id" = COALESCE("v"."request_id", "r"."request_id")
        FROM (VALUES ${valuesList}) AS "v"(
          "seller_account_id",
          "source",
          "external_id",
          "payload_hash",
          "fetched_at",
          "updated_at",
          "request_id"
        )
        WHERE "r"."seller_account_id" = "v"."seller_account_id"
          AND "r"."source" = "v"."source"
          AND "r"."external_id" = "v"."external_id"
          AND "r"."payload_hash" = "v"."payload_hash"
        RETURNING
          "r"."id" AS "id",
          "r"."seller_account_id" AS "seller_account_id",
          "r"."source" AS "source",
          "r"."external_id" AS "external_id",
          "r"."payload_hash" AS "payload_hash"
      `);

      for (const row of updated.rows) {
        const key = rawPayloadDedupKey(
          row.seller_account_id,
          row.source,
          row.external_id,
          row.payload_hash,
        );
        resultByKey.set(key, { inserted: false, payloadHash: row.payload_hash, id: row.id });
      }
      for (const entry of collided) {
        if (!resultByKey.has(entry.key)) {
          resultByKey.set(entry.key, { inserted: false, payloadHash: entry.payloadHash });
        }
      }
    }
  }

  const seenInsertedKey = new Set<string>();
  return preparedByInput.map((item) => {
    const resolved = resultByKey.get(item.key);
    if (!resolved) {
      return { inserted: false, payloadHash: item.payloadHash };
    }
    if (resolved.inserted && !seenInsertedKey.has(item.key)) {
      seenInsertedKey.add(item.key);
      return resolved;
    }
    return {
      inserted: false,
      payloadHash: resolved.payloadHash,
      ...(resolved.id ? { id: resolved.id } : {}),
    };
  });
}

/**
 * Redacts PII keys, computes a SHA-256 payload hash, and inserts raw payloads idempotently.
 * When an identical payload hash is fetched again (for example after reverting A -> B -> A),
 * `fetchedAt`, `updatedAt`, and non-empty `requestId` are updated while `inserted` stays false.
 */
export async function saveRawPayload(
  executor: DbExecutor,
  input: SaveRawPayloadInput,
): Promise<SaveRawPayloadResult> {
  const [result] = await saveRawPayloads(executor, [input]);
  if (!result) {
    throw new Error(`Failed to persist raw payload for ${input.externalId}`);
  }
  return result;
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
