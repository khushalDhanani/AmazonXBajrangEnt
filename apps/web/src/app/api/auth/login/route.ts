import { createWebSession, pruneWebSessions } from "@amazonxbaj/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  isHttpsRequest,
  loadAuthConfig,
  SESSION_TTL_SECONDS,
  sessionCookieOptions,
  signSessionToken,
  verifyCredentials,
} from "@/server/auth";
import { getDb } from "@/server/db";
import { parseJsonBody } from "@/server/json-body";
import { rejectUnsafeJsonWrite } from "@/server/json-write-guard";
import { loginClientKey, loginRateLimiter } from "@/server/login-rate-limit";

const REQUIRED = "Username and password are required";

const bodySchema = z.object({
  username: z.string(REQUIRED).trim().min(1, REQUIRED),
  password: z.string(REQUIRED).min(1, REQUIRED),
});

function tooManyAttempts(retryAfterSeconds: number): NextResponse {
  return NextResponse.json(
    { error: "Too many failed sign-in attempts. Try again later." },
    { status: 429, headers: { "retry-after": String(retryAfterSeconds) } },
  );
}

/**
 * Signs in with the configured operator credentials. Failed attempts are rate limited per client
 * and in total; a success starts a server-side session that logout can revoke.
 */
export async function POST(request: Request) {
  const rejected = rejectUnsafeJsonWrite(request);
  if (rejected) return rejected;

  const config = loadAuthConfig();
  if (!config) {
    return NextResponse.json(
      { error: "Authentication is not configured on the server" },
      { status: 503 },
    );
  }

  const client = loginClientKey(request);
  const waitSeconds = loginRateLimiter.retryAfterSeconds(client);
  if (waitSeconds > 0) return tooManyAttempts(waitSeconds);

  const parsed = await parseJsonBody(request, bodySchema);
  if (!parsed.ok) return parsed.response;

  if (!verifyCredentials(parsed.data.username, parsed.data.password, config)) {
    loginRateLimiter.recordFailure(client);
    const lockedFor = Math.max(
      loginRateLimiter.retryAfterSeconds(client),
      loginRateLimiter.globalRetryAfterSeconds(),
    );
    if (lockedFor > 0) return tooManyAttempts(lockedFor);
    return NextResponse.json({ error: "Invalid username or password" }, { status: 401 });
  }
  loginRateLimiter.recordSuccess(client);

  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  let sid: string;
  try {
    const db = getDb();
    // Expired and revoked sessions can never be used again, so each sign-in clears them out.
    await pruneWebSessions(db);
    sid = await createWebSession(db, {
      username: config.username,
      expiresAt: new Date(exp * 1000),
    });
  } catch {
    return NextResponse.json({ error: "Could not sign in; try again" }, { status: 500 });
  }

  const token = signSessionToken({ username: config.username, sid, exp }, config.secret);
  const response = NextResponse.json({ ok: true });
  response.cookies.set({
    ...sessionCookieOptions(isHttpsRequest(request), SESSION_TTL_SECONDS),
    value: token,
  });
  return response;
}
