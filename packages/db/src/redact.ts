import { createHash } from "node:crypto";
import type { Database } from "./db.js";
import { rawPayloads } from "./schema.js";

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
 */
export async function saveRawPayload(
  db: Database,
  input: SaveRawPayloadInput,
): Promise<SaveRawPayloadResult> {
  const sanitized = redactPii(input.payload);
  const serialized = canonicalJson(sanitized);
  const payloadHash = createHash("sha256").update(serialized, "utf8").digest("hex");

  const rows = await db
    .insert(rawPayloads)
    .values({
      sellerAccountId: input.sellerAccountId,
      source: input.source,
      externalId: input.externalId,
      requestId: input.requestId ?? null,
      payload: sanitized,
      payloadHash,
      fetchedAt: input.fetchedAt ?? new Date(),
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
  return insertedRow
    ? { inserted: true, payloadHash, id: insertedRow.id }
    : { inserted: false, payloadHash };
}
