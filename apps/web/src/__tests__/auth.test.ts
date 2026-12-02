import { ensureSellerAccount } from "@amazonxbaj/db";
import { createTestDatabase, type TestDatabase } from "@amazonxbaj/db/testing";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  loadAuthConfig,
  sanitizeRedirectTarget,
  SESSION_COOKIE_NAME,
  signSessionToken,
  verifyCredentials,
  verifySessionToken,
  type SessionPayload,
} from "../server/auth";
import { isDatabaseUnreachable } from "../server/db-unreachable";
import { LoginRateLimiter, loginClientKey } from "../server/login-rate-limit";

let testDb: TestDatabase | null = null;
let mockCookieToken: string | undefined;

vi.mock("@/server/db", () => ({
  getDb: () => {
    if (!testDb) throw new Error("test database not initialized");
    return testDb.db;
  },
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === SESSION_COOKIE_NAME && mockCookieToken ? { value: mockCookieToken } : undefined,
  }),
}));

import { POST as loginPost } from "../app/api/auth/login/route";
import { POST as logoutPost } from "../app/api/auth/logout/route";
import { POST as switchAccountPost } from "../app/api/session/account/route";
import { proxy } from "../proxy";

const SID = "22222222-2222-4222-8222-222222222222";

const TEST_ENV = {
  AUTH_USERNAME: "operator",
  AUTH_PASSWORD: "correct-horse-battery-staple",
  AUTH_SECRET: "test-signing-secret-0123456789abcdef",
};

describe("auth utilities", () => {
  it("fails closed when required auth env vars are missing", () => {
    expect(loadAuthConfig({})).toBeNull();
    expect(loadAuthConfig({ AUTH_USERNAME: "a", AUTH_PASSWORD: "b" })).toBeNull();
    expect(loadAuthConfig({ AUTH_USERNAME: "a", AUTH_SECRET: "c" })).toBeNull();
    expect(
      loadAuthConfig({ ...TEST_ENV, AUTH_SECRET: "replace_with_32_byte_random_secret" }),
    ).toBeNull();
    expect(
      loadAuthConfig({ ...TEST_ENV, AUTH_PASSWORD: "change_me_before_deployment" }),
    ).toBeNull();
    expect(loadAuthConfig(TEST_ENV)).toEqual({
      username: "operator",
      password: "correct-horse-battery-staple",
      secret: "test-signing-secret-0123456789abcdef",
    });
  });

  it("verifies credentials with constant-time checks", () => {
    const config = loadAuthConfig(TEST_ENV)!;
    expect(verifyCredentials("operator", "correct-horse-battery-staple", config)).toBe(true);
    expect(verifyCredentials(" operator ", "correct-horse-battery-staple", config)).toBe(true);
    expect(verifyCredentials("operator", "wrong", config)).toBe(false);
    expect(verifyCredentials("other", "correct-horse-battery-staple", config)).toBe(false);
  });

  it("signs and verifies session tokens, rejecting tampered or expired tokens", () => {
    const config = loadAuthConfig(TEST_ENV)!;
    const now = 1_700_000_000_000;
    const token = signSessionToken(
      {
        username: "operator",
        sid: SID,
        sellerAccountId: "11111111-1111-4111-8111-111111111111",
        exp: 1_700_003_600,
      },
      config.secret,
    );
    expect(verifySessionToken(token, config, now)).toEqual({
      username: "operator",
      sid: SID,
      sellerAccountId: "11111111-1111-4111-8111-111111111111",
      exp: 1_700_003_600,
    });

    // Tampered payload or signature is rejected.
    const [payloadPart, sigPart] = token.split(".");
    expect(verifySessionToken(`${payloadPart}x.${sigPart}`, config, now)).toBeNull();
    expect(verifySessionToken(`${payloadPart}.${sigPart}x`, config, now)).toBeNull();
    // Expired token is rejected.
    expect(verifySessionToken(token, config, 1_700_003_601_000)).toBeNull();
    // Token signed for another username is rejected.
    const otherUser = signSessionToken(
      { username: "someone", sid: SID, exp: 1_700_003_600 },
      config.secret,
    );
    expect(verifySessionToken(otherUser, config, now)).toBeNull();
    // A token from before revocable sessions (no sid) is no longer accepted.
    const legacy = signSessionToken(
      { username: "operator", exp: 1_700_003_600 } as unknown as SessionPayload,
      config.secret,
    );
    expect(verifySessionToken(legacy, config, now)).toBeNull();
  });

  it("sanitizes redirect targets to prevent open redirects", () => {
    expect(sanitizeRedirectTarget("/orders?status=SHIPPED")).toBe("/orders?status=SHIPPED");
    expect(sanitizeRedirectTarget("https://evil.example/")).toBe("/");
    expect(sanitizeRedirectTarget("//evil.example/")).toBe("/");
    expect(sanitizeRedirectTarget("/\\evil.example/")).toBe("/");
    expect(sanitizeRedirectTarget("/orders\nLocation: evil")).toBe("/");
    expect(sanitizeRedirectTarget(undefined)).toBe("/");
  });
});

describe("Next.js proxy and auth routes", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.AUTH_USERNAME = TEST_ENV.AUTH_USERNAME;
    process.env.AUTH_PASSWORD = TEST_ENV.AUTH_PASSWORD;
    process.env.AUTH_SECRET = TEST_ENV.AUTH_SECRET;
    process.env.TRUST_PROXY = "true";
    mockCookieToken = undefined;
  });

  afterEach(async () => {
    process.env = { ...originalEnv };
    await testDb?.drop();
    testDb = null;
  });

  it("blocks unauthenticated pages and APIs while keeping /api/health and /login public", async () => {
    expect(proxy(new NextRequest("http://localhost:3001/api/health")).status).toBe(200);
    expect(proxy(new NextRequest("http://localhost:3001/login")).status).toBe(200);

    const apiRes = proxy(new NextRequest("http://localhost:3001/api/order-cost-treatment"));
    expect(apiRes.status).toBe(401);

    const pageRes = proxy(new NextRequest("http://localhost:3001/orders?status=SHIPPED"));
    expect(pageRes.status).toBe(307);
    expect(pageRes.headers.get("location")).toBe(
      "http://localhost:3001/login?next=%2Forders%3Fstatus%3DSHIPPED",
    );

    const token = signSessionToken(
      { username: TEST_ENV.AUTH_USERNAME, sid: SID, exp: Math.floor(Date.now() / 1000) + 3600 },
      TEST_ENV.AUTH_SECRET,
    );
    const authedOrders = proxy(
      new NextRequest("http://localhost:3001/orders", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
      }),
    );
    expect(authedOrders.status).toBe(200);

    const authedLogin = proxy(
      new NextRequest("http://localhost:3001/login", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
      }),
    );
    // The proxy cannot see revocation, so it never redirects away from /login (the login page,
    // which checks the session in the database, does that). Redirecting here looped forever
    // with a revoked cookie.
    expect(authedLogin.status).toBe(200);
  });

  it("logs in, sets an HttpOnly session cookie, switches seller accounts, and logs out", async (ctx) => {
    try {
      testDb = await createTestDatabase();
    } catch (error: unknown) {
      return ctx.skip(
        `PostgreSQL unreachable (${error instanceof Error ? error.message : String(error)})`,
      );
    }

    const badLogin = await loginPost(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost" },
        body: JSON.stringify({ username: "operator", password: "wrong" }),
      }),
    );
    expect(badLogin.status).toBe(401);

    const goodLogin = await loginPost(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost" },
        body: JSON.stringify({ username: "operator", password: TEST_ENV.AUTH_PASSWORD }),
      }),
    );
    expect(goodLogin.status).toBe(200);
    const setCookie = goodLogin.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(setCookie.toLowerCase()).toContain("httponly");

    const tokenMatch = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(setCookie);
    mockCookieToken = tokenMatch?.[1];
    expect(mockCookieToken).toBeDefined();

    const storeA = await ensureSellerAccount(testDb.db, "Store A");
    const storeB = await ensureSellerAccount(testDb.db, "Store B");
    void storeA;

    const unknownAccount = await switchAccountPost(
      new Request("http://localhost/api/session/account", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost" },
        body: JSON.stringify({ sellerAccountId: "00000000-0000-4000-8000-000000000000" }),
      }),
    );
    expect(unknownAccount.status).toBe(404);

    const switched = await switchAccountPost(
      new Request("http://localhost/api/session/account", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost" },
        body: JSON.stringify({ sellerAccountId: storeB.id }),
      }),
    );
    expect(switched.status).toBe(200);
    const switchedCookie = switched.headers.get("set-cookie") ?? "";
    const switchedToken = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(switchedCookie)?.[1];
    const verified = verifySessionToken(switchedToken, loadAuthConfig(TEST_ENV)!);
    expect(verified?.sellerAccountId).toBe(storeB.id);

    // Logout from another site is rejected and leaves the session working.
    expect(
      (
        await logoutPost(
          new Request("http://localhost/api/auth/logout", {
            method: "POST",
            headers: { origin: "https://evil.example" },
          }),
        )
      ).status,
    ).toBe(403);

    const loggedOut = await logoutPost(
      new Request("http://localhost/api/auth/logout", {
        method: "POST",
        headers: { origin: "http://localhost" },
      }),
    );
    expect(loggedOut.status).toBe(200);
    expect(loggedOut.headers.get("set-cookie")).toContain("Max-Age=0");

    // The server revoked the session: the same (stolen) cookie no longer works.
    const afterLogout = await switchAccountPost(
      new Request("http://localhost/api/session/account", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost" },
        body: JSON.stringify({ sellerAccountId: storeB.id }),
      }),
    );
    expect(afterLogout.status).toBe(401);
  });

  it("locks a client out with 429 after 5 failed logins, even for the right password", async (ctx) => {
    try {
      testDb = await createTestDatabase();
    } catch (error: unknown) {
      return ctx.skip(
        `PostgreSQL unreachable (${error instanceof Error ? error.message : String(error)})`,
      );
    }
    const login = (password: string, ip: string) =>
      loginPost(
        new Request("http://localhost/api/auth/login", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost",
            "x-forwarded-for": ip,
          },
          body: JSON.stringify({ username: "operator", password }),
        }),
      );

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      expect((await login("wrong", "203.0.113.7")).status).toBe(401);
    }
    const fifth = await login("wrong", "203.0.113.7");
    expect(fifth.status).toBe(429);
    expect(Number(fifth.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await login(TEST_ENV.AUTH_PASSWORD, "203.0.113.7")).status).toBe(429);
    // Another client is not affected.
    expect((await login(TEST_ENV.AUTH_PASSWORD, "203.0.113.8")).status).toBe(200);
  });

  it("rejects a non-JSON login body before counting it", async () => {
    const res = await loginPost(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "content-type": "text/plain", origin: "http://localhost" },
        body: "username=operator&password=x",
      }),
    );
    expect(res.status).toBe(415);
  });
});

describe("LoginRateLimiter", () => {
  const options = {
    maxFailuresPerClient: 3,
    maxFailuresGlobal: 5,
    windowMs: 1000,
    lockoutMs: 5000,
  };

  it("locks a client after its limit and releases it after the lockout", () => {
    const limiter = new LoginRateLimiter(options);
    limiter.recordFailure("a", 0);
    limiter.recordFailure("a", 10);
    expect(limiter.retryAfterSeconds("a", 20)).toBe(0);
    limiter.recordFailure("a", 20);
    expect(limiter.retryAfterSeconds("a", 20)).toBe(5);
    expect(limiter.retryAfterSeconds("b", 20)).toBe(0);
    expect(limiter.retryAfterSeconds("a", 5020)).toBe(0);
  });

  it("forgets failures outside the window and on success", () => {
    const limiter = new LoginRateLimiter(options);
    limiter.recordFailure("a", 0);
    limiter.recordFailure("a", 10);
    limiter.recordFailure("a", 2000);
    expect(limiter.retryAfterSeconds("a", 2000)).toBe(0);
    limiter.recordFailure("a", 2010);
    limiter.recordSuccess("a");
    limiter.recordFailure("a", 2020);
    expect(limiter.retryAfterSeconds("a", 2020)).toBe(0);
  });

  it("locks every client once the global limit is reached across many addresses", () => {
    const limiter = new LoginRateLimiter(options);
    for (let i = 0; i < 5; i += 1) limiter.recordFailure(`client-${i}`, i);
    expect(limiter.globalRetryAfterSeconds(10)).toBe(5);
    // The global lockout is separate from the client's own, so the right password still works.
    expect(limiter.retryAfterSeconds("never-seen", 10)).toBe(0);
  });

  it("reads the client key from the proxy headers only when TRUST_PROXY=true", () => {
    const req = (headers: Record<string, string>) => new Request("http://localhost/", { headers });
    const trusted = { TRUST_PROXY: "true" };
    expect(loginClientKey(req({ "x-forwarded-for": "198.51.100.1, 10.0.0.1" }), trusted)).toBe(
      "198.51.100.1",
    );
    expect(loginClientKey(req({ "x-real-ip": "198.51.100.2" }), trusted)).toBe("198.51.100.2");
    expect(loginClientKey(req({}), trusted)).toBe("unknown");
    expect(loginClientKey(req({ "x-forwarded-for": "198.51.100.1" }), {})).toBe("unknown");
    expect(loginClientKey(req({ "x-real-ip": "198.51.100.2" }), { TRUST_PROXY: "1" })).toBe(
      "unknown",
    );
  });
});

describe("isDatabaseUnreachable", () => {
  const withCode = (code: string) =>
    new Error("Failed query", { cause: Object.assign(new Error("x"), { code }) });

  it("is true only when the database cannot be reached at all", () => {
    expect(isDatabaseUnreachable(withCode("ECONNREFUSED"))).toBe(true);
    expect(isDatabaseUnreachable(withCode("08006"))).toBe(true);
    expect(isDatabaseUnreachable(withCode("57P03"))).toBe(true);
    expect(isDatabaseUnreachable(withCode("3D000"))).toBe(true);
    expect(
      isDatabaseUnreachable(
        new AggregateError([Object.assign(new Error("x"), { code: "ECONNREFUSED" })]),
      ),
    ).toBe(true);
    // A failing query on a reachable database must not bypass the revocation check.
    expect(isDatabaseUnreachable(withCode("42P01"))).toBe(false);
    expect(isDatabaseUnreachable(withCode("40P01"))).toBe(false);
    expect(isDatabaseUnreachable(new Error("unexpected"))).toBe(false);
  });
});
