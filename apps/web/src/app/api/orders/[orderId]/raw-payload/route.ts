import { getOrderRawPayload } from "@amazonxbaj/db";
import { NextResponse } from "next/server";
import { getDb } from "@/server/db";
import { requireApiSession, resolveApiSellerAccount } from "@/server/session";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE = { "cache-control": "no-store" };

/** The order's PII-redacted raw Orders API payload, loaded only when the seller opens it. */
export async function GET(_request: Request, { params }: { params: Promise<{ orderId: string }> }) {
  const session = await requireApiSession();
  if (!session) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  const { orderId } = await params;
  if (!UUID_PATTERN.test(orderId)) {
    return NextResponse.json({ error: "Order not found" }, { status: 404, headers: NO_STORE });
  }

  const db = getDb();
  try {
    const account = await resolveApiSellerAccount(db, session, undefined);
    if (!account.ok) {
      return NextResponse.json({ error: account.error }, { status: account.status });
    }
    const raw = await getOrderRawPayload(db, orderId, account.sellerAccountId);
    if (!raw) {
      return NextResponse.json(
        { error: "No raw payload stored" },
        { status: 404, headers: NO_STORE },
      );
    }
    return NextResponse.json(raw, { headers: NO_STORE });
  } catch {
    return NextResponse.json(
      { error: "Could not load the raw payload" },
      { status: 500, headers: NO_STORE },
    );
  }
}
