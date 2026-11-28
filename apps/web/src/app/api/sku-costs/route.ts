import { upsertSkuCost } from "@amazonxbaj/db";
import { NextResponse } from "next/server";
import { parseGstRateInput, parseInrInput } from "@/lib/finance-query";
import { getDb } from "@/server/db";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_SKU_LENGTH = 128;

export async function POST(request: Request) {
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

  let sellerAccountId: string | undefined;
  if (record.sellerAccountId !== undefined && record.sellerAccountId !== null) {
    if (
      typeof record.sellerAccountId !== "string" ||
      !UUID_PATTERN.test(record.sellerAccountId.trim())
    ) {
      return NextResponse.json({ error: "Invalid sellerAccountId" }, { status: 400 });
    }
    sellerAccountId = record.sellerAccountId.trim();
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

  try {
    const saved = await upsertSkuCost(
      getDb(),
      {
        sellerAccountId,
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
