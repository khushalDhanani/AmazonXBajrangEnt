import { upsertSkuCost } from "@amazonxbaj/db";
import { NextResponse } from "next/server";
import { parseGstRateInput, parseInrInput } from "@/lib/finance-query";
import { getDb } from "@/server/db";
import { requireApiSession, resolveApiSellerAccount } from "@/server/session";
import { rejectUnsafeJsonWrite } from "@/server/json-write-guard";

const MAX_SKU_LENGTH = 128;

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
  const rawSku = typeof record.sku === "string" ? record.sku.trim() : "";
  if (!rawSku || rawSku.length > MAX_SKU_LENGTH) {
    return NextResponse.json(
      { error: `SKU must be between 1 and ${MAX_SKU_LENGTH} characters` },
      { status: 400 },
    );
  }

  const rawCogs = record.cogs === null || record.cogs === undefined ? null : String(record.cogs);
  const rawPackaging =
    record.packaging === null || record.packaging === undefined ? null : String(record.packaging);
  if (
    (record.cogs !== null && record.cogs !== undefined && typeof record.cogs !== "string") ||
    (record.packaging !== null &&
      record.packaging !== undefined &&
      typeof record.packaging !== "string")
  ) {
    return NextResponse.json(
      { error: "COGS and packaging must be decimal strings or null" },
      { status: 400 },
    );
  }

  const parsedCogs = parseInrInput(rawCogs, "COGS");
  if (!parsedCogs.ok) {
    return NextResponse.json({ error: parsedCogs.error }, { status: 400 });
  }
  const parsedPackaging = parseInrInput(rawPackaging, "Packaging cost");
  if (!parsedPackaging.ok) {
    return NextResponse.json({ error: parsedPackaging.error }, { status: 400 });
  }

  // GST fields are optional: an absent key keeps the saved value (the SKU costs tab omits them).
  let gstRateBp: number | null | undefined;
  if ("gstRate" in record) {
    if (record.gstRate !== null && typeof record.gstRate !== "string") {
      return NextResponse.json(
        { error: "GST % must be a decimal string or null" },
        { status: 400 },
      );
    }
    const parsedGst = parseGstRateInput(record.gstRate);
    if (!parsedGst.ok) {
      return NextResponse.json({ error: parsedGst.error }, { status: 400 });
    }
    gstRateBp = parsedGst.bp;
  }
  let gstMode: "inclusive" | "exclusive" | null | undefined;
  if ("gstMode" in record) {
    if (
      record.gstMode !== null &&
      record.gstMode !== "inclusive" &&
      record.gstMode !== "exclusive"
    ) {
      return NextResponse.json(
        { error: "GST mode must be inclusive, exclusive or null" },
        { status: 400 },
      );
    }
    gstMode = record.gstMode;
  }

  const db = getDb();
  try {
    const account = await resolveApiSellerAccount(db, session, record.sellerAccountId);
    if (!account.ok) {
      return NextResponse.json({ error: account.error }, { status: account.status });
    }
    const saved = await upsertSkuCost(
      db,
      {
        sellerAccountId: account.sellerAccountId,
        sku: rawSku,
        cogsMinor: parsedCogs.minor,
        packagingMinor: parsedPackaging.minor,
        gstRateBp,
        gstMode,
        currency: "INR",
      },
      { requireAmazonSku: true },
    );
    return NextResponse.json({
      ok: true,
      sellerAccountId: saved.sellerAccountId,
      sku: saved.sku,
      cogsMinor: saved.cogsMinor === null ? null : saved.cogsMinor.toString(),
      packagingMinor: saved.packagingMinor === null ? null : saved.packagingMinor.toString(),
      gstRateBp: saved.gstRateBp,
      gstMode: saved.gstMode,
      currency: saved.currency,
      updatedAt: saved.updatedAt.toISOString(),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to save SKU cost";
    const isClientError =
      message === "Seller account not found" ||
      message === "No seller account exists yet" ||
      message.startsWith("SKU not found in Amazon data");
    return NextResponse.json(
      { error: isClientError ? message : "Could not save SKU cost" },
      { status: isClientError ? 400 : 500 },
    );
  }
}
