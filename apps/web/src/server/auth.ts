import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE_NAME = "amazonxbaj_session";
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AuthConfig {
  username: string;
  password: string;
  secret: string;
}

export interface SessionPayload {
  username: string;
  /** The web_sessions row; the session is valid only while that row is active. */
  sid: string;
  sellerAccountId?: string;
  exp: number;
}

/**
 * Loads web authentication credentials and signing secret from the environment.
 * Returns null if any required variable is missing so callers fail closed.
 */
export function loadAuthConfig(
  env: Record<string, string | undefined> = process.env,
): AuthConfig | null {
  const username = env.AUTH_USERNAME?.trim() ?? "";
  const password = env.AUTH_PASSWORD ?? "";
  const secret = env.AUTH_SECRET?.trim() ?? "";
  // The .env.example placeholders are public, so a session signed with them could be forged.
  if (
    !username ||
    !password ||
    !secret ||
    password === "change_me_before_deployment" ||
    secret === "replace_with_32_byte_random_secret"
  ) {
    return null;
  }
  return { username, password, secret };
}

function timingSafeEqualStrings(a: string, b: string): boolean {
  const digestA = createHash("sha256").update(a, "utf8").digest();
  const digestB = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(digestA, digestB);
}

/** Verifies operator credentials using constant-time digest comparison. */
export function verifyCredentials(username: string, password: string, config: AuthConfig): boolean {
  const userOk = timingSafeEqualStrings(username.trim(), config.username);
  const passOk = timingSafeEqualStrings(password, config.password);
  return userOk && passOk;
}

/** Signs a session payload with HMAC-SHA256. */
export function signSessionToken(payload: SessionPayload, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = createHmac("sha256", secret).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}

/**
 * Verifies a signed session token against `config.secret`, expiration, and `config.username`.
 * Returns null for any malformed, tampered, or expired token. It does not check revocation:
 * `getServerSession` also requires the token's web_sessions row to be active.
 */
export function verifySessionToken(
  token: string | undefined,
  config: AuthConfig,
  nowMs: number = Date.now(),
): SessionPayload | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  if (!encoded || !signature) return null;

  const expectedSig = createHmac("sha256", config.secret).update(encoded).digest();
  const actualSig = Buffer.from(signature, "base64url");
  if (actualSig.length !== expectedSig.length || !timingSafeEqual(actualSig, expectedSig)) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return null;
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  if (
    typeof record.username !== "string" ||
    !timingSafeEqualStrings(record.username, config.username)
  ) {
    return null;
  }
  if (
    typeof record.exp !== "number" ||
    !Number.isInteger(record.exp) ||
    record.exp * 1000 <= nowMs
  ) {
    return null;
  }
  // Tokens from before revocable sessions have no sid: they are no longer accepted.
  if (typeof record.sid !== "string" || !UUID_PATTERN.test(record.sid)) {
    return null;
  }
  if (
    record.sellerAccountId !== undefined &&
    (typeof record.sellerAccountId !== "string" || !UUID_PATTERN.test(record.sellerAccountId))
  ) {
    return null;
  }

  return {
    username: record.username,
    sid: record.sid,
    ...(typeof record.sellerAccountId === "string"
      ? { sellerAccountId: record.sellerAccountId }
      : {}),
    exp: record.exp,
  };
}

/** Prevents open redirects: only allows same-origin relative paths starting with a single slash. */
export function sanitizeRedirectTarget(raw: string | null | undefined): string {
  if (!raw) return "/";
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/\\") ||
    /[\u0000-\u001f\u007f]/.test(trimmed)
  ) {
    return "/";
  }
  return trimmed;
}

/** Determines whether the incoming request arrived over HTTPS (directly or via proxy). */
export function isHttpsRequest(request: Request): boolean {
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  if (forwardedProto) {
    return forwardedProto === "https";
  }
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return false;
  }
}

export function sessionCookieOptions(secure: boolean, maxAge = SESSION_TTL_SECONDS) {
  return {
    name: SESSION_COOKIE_NAME,
    httpOnly: true,
    sameSite: "lax" as const,
    secure,
    path: "/",
    maxAge,
  };
}
