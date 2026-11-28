import { bulkUpsertSkuCosts } from "@amazonxbaj/db";
import { NextResponse } from "next/server";
import { parseGstRateInput, parseInrInput } from "@/lib/inr-input";
import { validateBulkRow } from "@/lib/sku-cost-csv";
import { getDb } from "@/server/db";
import { requireApiSession, resolveApiSellerAccount } from "@/server/session";
import { rejectUnsafeJsonWrite } from "@/server/json-write-guard";

const MAX_ROWS = 2000;

function optionalString(value: unknown): string | undefined | null {
  if (value === undefined) return undefined;
  return typeof value === "string" ? value : null;
}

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

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 });
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return NextResponse.json({ error: "Request body must be a JSON object" }, { status: 400 });
  }
  const record = body as Record<string, unknown>;
  if (!Array.isArray(record.rows) || record.rows.length === 0 || record.rows.length > MAX_ROWS) {
    return NextResponse.json(
      { error: `rows must be an array of 1 to ${MAX_ROWS} items` },
      { status: 400 },
    );
  }

  const errors: string[] = [];
  const rows: Parameters<typeof bulkUpsertSkuCosts>[2][number][] = [];
  record.rows.forEach((raw: unknown, index) => {
    const item = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    const fields = {
      sku: optionalString(item.sku),
      cogs: optionalString(item.cogs),
      packing: optionalString(item.packing),
      gstRate: optionalString(item.gstRate),
      gstMode: optionalString(item.gstMode),
    };
    if (Object.values(fields).includes(null) || !fields.sku) {
      errors.push(`Row ${index + 1}: fields must be strings and sku is required`);
      return;
    }
    const result = validateBulkRow({
      sku: fields.sku,
      cogs: fields.cogs ?? undefined,
      packing: fields.packing ?? undefined,
      gstRate: fields.gstRate ?? undefined,
      gstMode: fields.gstMode ?? undefined,
    });
    if (!result.ok) {
      errors.push(`Row ${index + 1}: ${result.error}`);
      return;
    }
    const { row } = result;
    const cogs = row.cogs === undefined ? undefined : parseInrInput(row.cogs, "COGS");
    const packing = row.packing === undefined ? undefined : parseInrInput(row.packing, "Packing");
    const gst = row.gstRate === undefined ? undefined : parseGstRateInput(row.gstRate);
    rows.push({
      sku: row.sku,
      ...(cogs?.ok ? { cogsMinor: cogs.minor } : {}),
      ...(packing?.ok ? { packagingMinor: packing.minor } : {}),
      ...(gst?.ok ? { gstRateBp: gst.bp } : {}),
      ...(row.gstMode ? { gstMode: row.gstMode } : {}),
    });
  });
  if (errors.length > 0) {
    return NextResponse.json({ error: "Invalid rows; nothing was saved", errors }, { status: 400 });
  }

  const db = getDb();
  try {
    const account = await resolveApiSellerAccount(db, session, record.sellerAccountId);
    if (!account.ok) {
      return NextResponse.json({ error: account.error }, { status: account.status });
    }
    const saved = await bulkUpsertSkuCosts(db, account.sellerAccountId, rows);
    return NextResponse.json({ ok: true, saved });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "";
    const isClientError =
      message.startsWith("SKUs not found in Amazon data") ||
      message.startsWith("Duplicate SKUs") ||
      message.startsWith("COGS") ||
      message.startsWith("Packaging") ||
      message.startsWith("GST");
    return NextResponse.json(
      { error: isClientError ? `${message}; nothing was saved` : "Could not save SKU costs" },
      { status: isClientError ? 400 : 500 },
    );
  }
}
