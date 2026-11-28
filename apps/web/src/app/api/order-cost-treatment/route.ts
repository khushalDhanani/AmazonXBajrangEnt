import { OrderNotFoundError, setOrderCostTreatment } from "@amazonxbaj/db";
import { NextResponse } from "next/server";
import { getDb } from "@/server/db";
import { requireApiSession, resolveApiSellerAccount } from "@/server/session";
import { rejectUnsafeJsonWrite } from "@/server/json-write-guard";

const MAX_ORDER_ID_LENGTH = 64;

/** Saves the seller's recovered/lost mark for a returned order's COGS and packing. */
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

  const db = getDb();
  try {
    const account = await resolveApiSellerAccount(db, session, record.sellerAccountId);
    if (!account.ok) {
      return NextResponse.json({ error: account.error }, { status: account.status });
    }
    await setOrderCostTreatment(db, account.sellerAccountId, amazonOrderId, treatment);
    return NextResponse.json({ ok: true, treatment });
  } catch (error: unknown) {
    const notFound = error instanceof OrderNotFoundError;
    return NextResponse.json(
      { error: notFound ? "Order not found" : "Could not save the returned-cost mark" },
      { status: notFound ? 404 : 500 },
    );
  }
}
