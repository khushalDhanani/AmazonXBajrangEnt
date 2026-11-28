import { setOrderCostTreatment } from "@amazonxbaj/db";
import { NextResponse } from "next/server";
import { getDb } from "@/server/db";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ORDER_ID_LENGTH = 64;

/** Saves the seller's recovered/lost mark for a returned order's COGS and packing. */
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
  const sellerAccountId =
    typeof record.sellerAccountId === "string" ? record.sellerAccountId.trim() : "";
  if (!UUID_PATTERN.test(sellerAccountId)) {
    return NextResponse.json({ error: "Invalid sellerAccountId" }, { status: 400 });
  }
  const amazonOrderId = typeof record.amazonOrderId === "string" ? record.amazonOrderId.trim() : "";
  if (!amazonOrderId || amazonOrderId.length > MAX_ORDER_ID_LENGTH) {
    return NextResponse.json({ error: "Invalid amazonOrderId" }, { status: 400 });
  }
  const treatment = record.treatment;
  if (treatment !== null && treatment !== "recovered" && treatment !== "lost") {
    return NextResponse.json(
      { error: "treatment must be recovered, lost or null" },
      { status: 400 },
    );
  }

  try {
    await setOrderCostTreatment(getDb(), sellerAccountId, amazonOrderId, treatment);
    return NextResponse.json({ ok: true, treatment });
  } catch (error: unknown) {
    const notFound = error instanceof Error && error.message === "Order not found";
    return NextResponse.json(
      { error: notFound ? "Order not found" : "Could not save the returned-cost mark" },
      { status: notFound ? 404 : 500 },
    );
  }
}
