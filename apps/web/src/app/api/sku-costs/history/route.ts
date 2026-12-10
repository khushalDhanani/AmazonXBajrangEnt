import { listSkuCostVersions } from "@amazonxbaj/db";
import { NextResponse } from "next/server";
import { getDb } from "@/server/db";
import { requireApiSession, resolveApiSellerAccount } from "@/server/session";

const MAX_SKU_LENGTH = 128;

export async function GET(request: Request) {
  const session = await requireApiSession();
  if (!session) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const sku = searchParams.get("sku")?.trim() ?? "";
  if (!sku || sku.length > MAX_SKU_LENGTH) {
    return NextResponse.json(
      { error: `SKU must be between 1 and ${MAX_SKU_LENGTH} characters` },
      { status: 400 },
    );
  }
  const sellerAccountId = searchParams.get("sellerAccountId") ?? undefined;

  const db = getDb();
  try {
    const account = await resolveApiSellerAccount(db, session, sellerAccountId);
    if (!account.ok) {
      return NextResponse.json({ error: account.error }, { status: account.status });
    }
    const versions = await listSkuCostVersions(db, account.sellerAccountId, sku);
    return NextResponse.json({
      ok: true,
      sku,
      versions: versions.map((v) => ({
        id: v.id,
        cogsMinor: v.cogsMinor === null ? null : v.cogsMinor.toString(),
        packagingMinor: v.packagingMinor === null ? null : v.packagingMinor.toString(),
        gstRateBp: v.gstRateBp,
        gstMode: v.gstMode,
        currency: v.currency,
        effectiveFrom: v.effectiveFrom.toISOString(),
        createdAt: v.createdAt.toISOString(),
      })),
    });
  } catch {
    return NextResponse.json({ error: "Could not load SKU cost history" }, { status: 500 });
  }
}
