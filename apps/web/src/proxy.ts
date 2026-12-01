import { NextResponse, type NextRequest } from "next/server";
import { loadAuthConfig, SESSION_COOKIE_NAME, verifySessionToken } from "@/server/auth";

const PUBLIC_PATHS = new Set(["/api/health", "/api/auth/login", "/api/auth/logout"]);

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (PUBLIC_PATHS.has(pathname)) {
    return NextResponse.next();
  }

  const config = loadAuthConfig();
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = config ? verifySessionToken(token, config) : null;

  // The login page itself sends a signed-in visitor on: only it can check that the session has
  // not been revoked, so the proxy (signature only) never redirects away from /login.
  if (pathname === "/login") {
    return NextResponse.next();
  }

  if (!session) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const loginUrl = new URL("/login", request.url);
    const next = `${pathname}${search}`;
    if (next !== "/") {
      loginUrl.searchParams.set("next", next);
    }
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
