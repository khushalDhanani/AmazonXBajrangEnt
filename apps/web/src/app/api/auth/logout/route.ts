import { revokeWebSession } from "@amazonxbaj/db";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  isHttpsRequest,
  loadAuthConfig,
  SESSION_COOKIE_NAME,
  sessionCookieOptions,
  verifySessionToken,
} from "@/server/auth";
import { getDb } from "@/server/db";
import { rejectCrossOrigin } from "@/server/json-write-guard";

/** Signs out: revokes the session on the server, so its cookie stops working, then clears it. */
export async function POST(request: Request) {
  const rejected = rejectCrossOrigin(request);
  if (rejected) return rejected;

  const config = loadAuthConfig();
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  const session = config ? verifySessionToken(token, config) : null;
  if (session) {
    try {
      await revokeWebSession(getDb(), { id: session.sid, username: session.username });
    } catch {
      return NextResponse.json({ error: "Could not sign out; try again" }, { status: 500 });
    }
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set({
    ...sessionCookieOptions(isHttpsRequest(request), 0),
    value: "",
  });
  return response;
}
