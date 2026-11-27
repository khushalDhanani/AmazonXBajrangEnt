# Engineering Standards

- **Server-only Amazon integration**: Amazon SP-API and LWA code runs server-side only (`packages/spapi`, `apps/worker`, `apps/web/src/server/**`, `apps/web/src/app/api/**`). Never expose secrets in `NEXT_PUBLIC_` variables or log tokens/secrets.
- **Strict TypeScript & runtime validation**: Keep TypeScript `strict` enabled with zero `any`; validate all external inputs and boundaries with `zod`.
- **Tests with every change**: Every feature or bug fix ships with unit/integration tests.
- **Structured JSON logging**: Use `pino` structured JSON logs with automatic redaction for tokens, secrets, and auth headers.
- **Database safety**: Apply schema changes exclusively via migrations.
- **Idempotent background jobs**: Worker jobs must be idempotent and safe to retry on failure.
- **Git hygiene**: Use Conventional Commits, never commit secrets or `.env` files, and keep dependencies pinned.
