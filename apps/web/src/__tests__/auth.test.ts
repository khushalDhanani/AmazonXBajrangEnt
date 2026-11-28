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
} from "../server/auth";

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
        sellerAccountId: "11111111-1111-4111-8111-111111111111",
        exp: 1_700_003_600,
      },
      config.secret,
    );
    expect(verifySessionToken(token, config, now)).toEqual({
      username: "operator",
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
    const otherUser = signSessionToken({ username: "someone", exp: 1_700_003_600 }, config.secret);
    expect(verifySessionToken(otherUser, config, now)).toBeNull();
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
      { username: TEST_ENV.AUTH_USERNAME, exp: Math.floor(Date.now() / 1000) + 3600 },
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
    expect(authedLogin.status).toBe(307);
    expect(authedLogin.headers.get("location")).toBe("http://localhost:3001/");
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

    const loggedOut = logoutPost(
      new Request("http://localhost/api/auth/logout", { method: "POST" }),
    );
    expect(loggedOut.status).toBe(200);
    expect(loggedOut.headers.get("set-cookie")).toContain("Max-Age=0");
  });
});
