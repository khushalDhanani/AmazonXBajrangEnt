import { NextResponse } from "next/server";
import {
  isHttpsRequest,
  loadAuthConfig,
  SESSION_TTL_SECONDS,
  sessionCookieOptions,
  signSessionToken,
  verifyCredentials,
} from "@/server/auth";
import { rejectUnsafeJsonWrite } from "@/server/json-write-guard";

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
  const username = typeof record.username === "string" ? record.username : "";
  const password = typeof record.password === "string" ? record.password : "";
  if (!username.trim() || !password) {
    return NextResponse.json({ error: "Username and password are required" }, { status: 400 });
  }

  if (!verifyCredentials(username, password, config)) {
    return NextResponse.json({ error: "Invalid username or password" }, { status: 401 });
  }

  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const token = signSessionToken({ username: config.username, exp }, config.secret);
  const response = NextResponse.json({ ok: true });
  response.cookies.set({
    ...sessionCookieOptions(isHttpsRequest(request), SESSION_TTL_SECONDS),
    value: token,
  });
  return response;
}
