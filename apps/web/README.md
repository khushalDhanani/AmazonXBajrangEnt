# @amazonxbaj/web

## Overview

Next.js 16 App Router app (dev port 3001): seller dashboard pages and JSON API route handlers. It reads synced data from PostgreSQL through `@amazonxbaj/db`; it never calls Amazon SP-API (`package.json` has no `@amazonxbaj/spapi` dependency).

## Interface

- `src/proxy.ts:proxy` - auth gate on every path except `/_next/static`, `/_next/image`, `favicon.ico`. Public without a session: `/api/health`, `/api/auth/login`, `/api/auth/logout` (the `PUBLIC_PATHS` set, `src/proxy.ts:4`), and `/login`, which a separate check lets through after the token is read (`src/proxy.ts:18-20`). Unauthenticated `/api/*` gets 401 JSON; pages redirect to `/login`, with `?next=<path>` added unless the target is `/` (`src/proxy.ts:28-30`).
- `src/instrumentation.ts:register` - on Node runtime start, runs `refuseToStartIfSchemaBehind`.
- Routes and API handlers: [./src/app/README.md](./src/app/README.md)
- Server-only helpers (auth, session, db, guards): [./src/server/README.md](./src/server/README.md)
- Pure helpers (formatting, query state, CSV, INR input): [./src/lib/README.md](./src/lib/README.md)
- Components: [./src/components/README.md](./src/components/README.md)

## Invariants

- Server start fails when the database is reachable but has pending migrations; an unreachable database only warns (`src/server/schema-check.ts:checkDatabaseSchema`).
- Auth fails closed if `AUTH_USERNAME`, `AUTH_PASSWORD` or `AUTH_SECRET` is missing (`src/server/auth.ts:loadAuthConfig`).
- The proxy checks only the session signature; revocation is checked server-side by `getServerSession` (`src/proxy.ts`, `src/server/session.ts`).

## Side Effects

- PostgreSQL reads/writes through `@amazonxbaj/db` (`src/server/db.ts:getDb`).
- Session cookie `amazonxbaj_session` set/cleared by the auth routes.

## Verification

- Run: `pnpm --filter @amazonxbaj/web test`
- E2E (separate): `pnpm e2e`
