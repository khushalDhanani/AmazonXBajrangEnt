import { NextResponse } from "next/server";

/**
 * Rejects a request whose browser-sent Origin does not match the host it was made to (or that
 * has no Origin). Returns null when allowed.
 */
export function rejectCrossOrigin(request: Request): NextResponse | null {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host") ?? new URL(request.url).host;
  let originHost: string | null = null;
  try {
    originHost = origin ? new URL(origin).host : null;
  } catch {
    originHost = null;
  }
  if (originHost === null || originHost !== host) {
    return NextResponse.json({ error: "Cross-origin request rejected" }, { status: 403 });
  }
  return null;
}

/**
 * Rejects cross-site and non-JSON writes before the body is read. A cross-site page can POST a
 * text/plain body without a CORS preflight, so the body must be declared as application/json, and
 * the Origin must match the app (see `rejectCrossOrigin`). Returns null when allowed.
 */
export function rejectUnsafeJsonWrite(request: Request): NextResponse | null {
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  }
  return rejectCrossOrigin(request);
}
