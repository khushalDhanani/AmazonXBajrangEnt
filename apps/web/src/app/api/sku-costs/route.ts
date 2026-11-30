import { SkuCostInputError, upsertSkuCost } from "@amazonxbaj/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { parseGstRateInput, parseInrInput } from "@/lib/finance-query";
import { parseEffectiveDate } from "@/lib/sku-cost-csv";
import { getDb } from "@/server/db";
import { parseJsonBody } from "@/server/json-body";
import { requireApiSession, resolveApiSellerAccount } from "@/server/session";
import { rejectUnsafeJsonWrite } from "@/server/json-write-guard";

const MAX_SKU_LENGTH = 128;
const SKU_MESSAGE = `SKU must be between 1 and ${MAX_SKU_LENGTH} characters`;
const decimalOrNull = (message: string) => z.string(message).nullish();

const bodySchema = z.object({
  sku: z.string(SKU_MESSAGE).trim().min(1, SKU_MESSAGE).max(MAX_SKU_LENGTH, SKU_MESSAGE),
  cogs: decimalOrNull("COGS and packaging must be decimal strings or null"),
  packaging: decimalOrNull("COGS and packaging must be decimal strings or null"),
  // Absent keeps the saved value; null clears it.
  gstRate: z.string("GST % must be a decimal string or null").nullable().optional(),
  gstMode: z
    .enum(["inclusive", "exclusive"], "GST mode must be inclusive, exclusive or null")
    .nullable()
    .optional(),
  // YYYY-MM-DD (Asia/Kolkata) the price starts; absent = now.
  effectiveFrom: z.string("Effective date must be a date as YYYY-MM-DD").optional(),
  // Validated against the session by resolveApiSellerAccount.
  sellerAccountId: z.unknown().optional(),
});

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

  const parsedCogs = parseInrInput(body.cogs ?? null, "COGS");
  if (!parsedCogs.ok) {
    return NextResponse.json({ error: parsedCogs.error }, { status: 400 });
  }
  const parsedPackaging = parseInrInput(body.packaging ?? null, "Packaging cost");
  if (!parsedPackaging.ok) {
    return NextResponse.json({ error: parsedPackaging.error }, { status: 400 });
  }

  // GST fields are optional: an absent key keeps the saved value (the SKU costs tab omits them).
  let gstRateBp: number | null | undefined;
  if (body.gstRate !== undefined) {
    const parsedGst = parseGstRateInput(body.gstRate);
    if (!parsedGst.ok) {
      return NextResponse.json({ error: parsedGst.error }, { status: 400 });
    }
    gstRateBp = parsedGst.bp;
  }
  const gstMode = body.gstMode;
  let effectiveFrom: Date | undefined;
  if (body.effectiveFrom !== undefined) {
    const parsedDate = parseEffectiveDate(body.effectiveFrom);
    if (!parsedDate.ok) {
      return NextResponse.json({ error: parsedDate.error }, { status: 400 });
    }
    effectiveFrom = parsedDate.date;
  }

  const db = getDb();
  try {
    const account = await resolveApiSellerAccount(db, session, body.sellerAccountId);
    if (!account.ok) {
      return NextResponse.json({ error: account.error }, { status: account.status });
    }
    const saved = await upsertSkuCost(
      db,
      {
        sellerAccountId: account.sellerAccountId,
        sku: body.sku,
        cogsMinor: parsedCogs.minor,
        packagingMinor: parsedPackaging.minor,
        gstRateBp,
        gstMode,
        currency: "INR",
        effectiveFrom,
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
    if (error instanceof SkuCostInputError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return NextResponse.json({ error: "Could not save SKU cost" }, { status: 500 });
  }
}
