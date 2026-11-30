# src/server

## Overview

Server-only helpers for route handlers and server components: authentication, sessions, database access, request guards and start-up checks.

## Interface

- `auth.ts`: `SESSION_COOKIE_NAME`, `SESSION_TTL_SECONDS` (7 days), `AuthConfig`, `SessionPayload`, `loadAuthConfig`, `verifyCredentials`, `signSessionToken`, `verifySessionToken`, `sanitizeRedirectTarget`, `isHttpsRequest`, `sessionCookieOptions`.
- `session.ts`: `getServerSession` (React `cache`), `requirePageSession`, `requireApiSession`, `resolveActiveSellerAccount`, `safeResolveSellerAccounts`, `resolveApiSellerAccount`, `ActiveSellerContext`, `ApiSellerResolution`.
- `db.ts:getDb` - one shared `@amazonxbaj/db` client per process.
- `json-body.ts:parseJsonBody` - zod-validated JSON body parsing.
- `json-write-guard.ts`: `rejectCrossOrigin`, `rejectUnsafeJsonWrite`.
- `login-rate-limit.ts`: `LoginRateLimiter`, `LoginRateLimitOptions`, `DEFAULT_LOGIN_RATE_LIMIT`, `loginClientKey`, `loginRateLimiter`.
- `schema-check.ts`: `checkDatabaseSchema`, `refuseToStartIfSchemaBehind`.
- `db-unreachable.ts:isDatabaseUnreachable`, `clock.ts:getServerNow`, `marketplace.ts:marketplaceDisplayName`.

## Invariants

- Credentials compared in constant time via SHA-256 digests (`auth.ts:verifyCredentials`).
- `verifySessionToken` does not check revocation; a session is valid only while its `web_sessions` row is active (`auth.ts:SessionPayload.sid`, `session.ts:getServerSession`).
- JSON writes require `Content-Type: application/json` (else 415) and an Origin matching Host (else 403) (`json-write-guard.ts`).
- Login lockout: 5 failures per client / 50 global per 15 min, 15 min lockout, in process memory only (`login-rate-limit.ts:DEFAULT_LOGIN_RATE_LIMIT`).
- `getServerNow` honours `DASHBOARD_NOW_ISO` only when `SPAPI_MODE` is `mock`; an unset `SPAPI_MODE` counts as mock, and a value that does not parse as a date is ignored (`clock.ts:6-13`).
- With `DATABASE_URL` unset, the start-up schema check only warns and the server keeps starting (`schema-check.ts:21-23`).
- `getDb` is lazy so `next build` needs no `DATABASE_URL` (`db.ts`).
- Schema check is skipped during `next build` (`schema-check.ts:PRODUCTION_BUILD_PHASE`).

## Side Effects

- Database connection pool on `globalThis.amazonxbajDb` (`db.ts`).
- In-memory login failure counters (`login-rate-limit.ts`).
- Process exit at start-up when `checkDatabaseSchema` throws (`schema-check.ts:refuseToStartIfSchemaBehind`); today it throws only `PendingMigrationsError`, so in practice this means pending migrations.

## Verification

- Run: `pnpm --filter @amazonxbaj/web test`
