import { bulkUpsertSkuCosts, SkuCostInputError } from "@amazonxbaj/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { parseGstRateInput, parseInrInput } from "@/lib/inr-input";
import { parseEffectiveDate, validateBulkRow } from "@/lib/sku-cost-csv";
import { getDb } from "@/server/db";
import { parseJsonBody } from "@/server/json-body";
import { requireApiSession, resolveApiSellerAccount } from "@/server/session";
import { rejectUnsafeJsonWrite } from "@/server/json-write-guard";

const MAX_ROWS = 2000;

const ROWS_MESSAGE = `rows must be an array of 1 to ${MAX_ROWS} items`;

const bodySchema = z.object({
  rows: z.array(z.unknown(), ROWS_MESSAGE).min(1, ROWS_MESSAGE).max(MAX_ROWS, ROWS_MESSAGE),
  // Validated against the session by resolveApiSellerAccount.
  sellerAccountId: z.unknown().optional(),
});

/** One row: every field a string when present, and a non-empty SKU. */
const rowSchema = z.object({
  sku: z.string().min(1),
  cogs: z.string().optional(),
  packing: z.string().optional(),
  gstRate: z.string().optional(),
  gstMode: z.string().optional(),
  effectiveFrom: z.string().optional(),
});

/**
 * Saves COGS / packing / GST inputs for many SKUs at once (bulk edit and CSV import). Blank or
 * absent fields are left unchanged. All rows are validated first; nothing is saved if any row is
 * invalid or names a SKU Amazon never returned.
 */
export async function POST(request: Request) {
  const rejected = rejectUnsafeJsonWrite(request);
  if (rejected) return rejected;

  const session = await requireApiSession();
  if (!session) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const parsed = await parseJsonBody(request, bodySchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const errors: string[] = [];
  const rows: Parameters<typeof bulkUpsertSkuCosts>[2][number][] = [];
  body.rows.forEach((raw, index) => {
    const fields = rowSchema.safeParse(raw);
    if (!fields.success) {
      errors.push(`Row ${index + 1}: fields must be strings and sku is required`);
      return;
    }
    const result = validateBulkRow(fields.data);
    if (!result.ok) {
      errors.push(`Row ${index + 1}: ${result.error}`);
      return;
    }
    const { row } = result;
    const cogs = row.cogs === undefined ? undefined : parseInrInput(row.cogs, "COGS");
    const packing = row.packing === undefined ? undefined : parseInrInput(row.packing, "Packing");
    const gst = row.gstRate === undefined ? undefined : parseGstRateInput(row.gstRate);
    const effective =
      row.effectiveFrom === undefined ? undefined : parseEffectiveDate(row.effectiveFrom);
    rows.push({
      sku: row.sku,
      ...(cogs?.ok ? { cogsMinor: cogs.minor } : {}),
      ...(packing?.ok ? { packagingMinor: packing.minor } : {}),
      ...(gst?.ok ? { gstRateBp: gst.bp } : {}),
      ...(row.gstMode ? { gstMode: row.gstMode } : {}),
      ...(effective?.ok ? { effectiveFrom: effective.date } : {}),
    });
  });
  if (errors.length > 0) {
    return NextResponse.json({ error: "Invalid rows; nothing was saved", errors }, { status: 400 });
  }

  const db = getDb();
  try {
    const account = await resolveApiSellerAccount(db, session, body.sellerAccountId);
    if (!account.ok) {
      return NextResponse.json({ error: account.error }, { status: account.status });
    }
    const saved = await bulkUpsertSkuCosts(db, account.sellerAccountId, rows);
    return NextResponse.json({ ok: true, saved });
  } catch (error: unknown) {
    if (error instanceof SkuCostInputError) {
      return NextResponse.json({ error: `${error.message}; nothing was saved` }, { status: 400 });
    }
    return NextResponse.json({ error: "Could not save SKU costs" }, { status: 500 });
  }
}
