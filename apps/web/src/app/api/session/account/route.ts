import { listSellerAccounts } from "@amazonxbaj/db";
import { NextResponse } from "next/server";
import {
  isHttpsRequest,
  loadAuthConfig,
  sessionCookieOptions,
  signSessionToken,
} from "@/server/auth";
import { getDb } from "@/server/db";
import { requireApiSession } from "@/server/session";
import { rejectUnsafeJsonWrite } from "@/server/json-write-guard";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Switches the active seller account stored in the signed session cookie. */
export async function POST(request: Request) {
  const rejected = rejectUnsafeJsonWrite(request);
  if (rejected) return rejected;

  const session = await requireApiSession();
  const config = loadAuthConfig();
  if (!session || !config) {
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
  const sellerAccountId =
    typeof record.sellerAccountId === "string" ? record.sellerAccountId.trim() : "";
  if (!UUID_PATTERN.test(sellerAccountId)) {
    return NextResponse.json({ error: "Invalid sellerAccountId" }, { status: 400 });
  }

  let accounts;
  try {
    accounts = await listSellerAccounts(getDb());
  } catch {
    return NextResponse.json({ error: "Could not switch seller account" }, { status: 500 });
  }
  if (!accounts.some((account) => account.id === sellerAccountId)) {
    return NextResponse.json({ error: "Seller account not found" }, { status: 404 });
  }

  const remainingSeconds = Math.max(1, session.exp - Math.floor(Date.now() / 1000));
  const token = signSessionToken(
    { username: session.username, sid: session.sid, sellerAccountId, exp: session.exp },
    config.secret,
  );
  const response = NextResponse.json({ ok: true, sellerAccountId });
  response.cookies.set({
    ...sessionCookieOptions(isHttpsRequest(request), remainingSeconds),
    value: token,
  });
  return response;
}
