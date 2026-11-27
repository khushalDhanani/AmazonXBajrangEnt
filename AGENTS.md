# AGENTS.md

Read STANDARDS.md before every task.

Amazon India (amazon.in) seller dashboard: orders, shipping, fees, GST/TCS. pnpm monorepo, Node 20+.

# Core Policies

## 1. Zero Assumption Policy

- Never assume requirements, business rules, API behaviour, data formats, configuration, architecture or intended functionality.
- Verify requirements against actual source code, official documentation, schemas, tests or explicitly provided instructions.
- Never invent API fields, endpoints, fee names, tax rules, database structures, environment variables, business logic or expected results.
- If information is unknown, explicitly identify it as unknown.
- Ask the user before proceeding when an unknown or ambiguity materially affects implementation, security, architecture, financial calculations or business logic.
- Do not silently make important decisions based on guesswork.
- Inspect the existing codebase before modifying files.
- Read the relevant AGENTS.md instructions before touching a directory.
- Follow existing architecture, conventions and patterns unless the task explicitly requires a change.
- Do not implement speculative features or functionality for hypothetical future needs.
- Do not broaden the scope of the task.
- Do only what has been requested.
- Distinguish verified facts from assumptions and unresolved questions in reports.
- Prefer official Amazon documentation and actual project implementation over unreliable external examples.
- If official documentation cannot confirm something, do not present it as verified.

## 2. No Dead Code Policy

- Do not introduce dead, unused, redundant, unreachable or unnecessary code.
- Do not leave unused imports, variables, functions, components, types, files or dependencies.
- Remove obsolete or redundant code directly related to the requested task when it is safe to do so.
- Do not leave commented-out code, temporary debugging statements, abandoned implementations or unnecessary placeholders.
- Do not add TODOs unless they are genuinely necessary and explicitly justified.
- Every new file, function, component, variable, dependency and abstraction must have an actual purpose.
- Do not create unnecessary wrappers, abstractions, helpers or utilities.
- Do not duplicate existing functionality.
- Reuse existing code where appropriate.
- Do not retain code merely for hypothetical future use.
- Do not create files that are not required.
- Review every change for unnecessary complexity, duplicate logic and dead code before finishing.
- Remove unnecessary code introduced during implementation.
- Do not delete unrelated existing functionality or perform unrelated cleanup.
- Never sacrifice working functionality for cosmetic cleanup.

## 3. Scope Control Policy

- Implement only the requested task.
- Do not add extra features, UI elements, endpoints, workflows, dependencies or architecture changes without permission.
- Do not refactor unrelated code.
- Do not redesign existing UI unless requested.
- Do not modify unrelated files.
- Do not change established business logic unless the task requires it.
- If a task can be completed with a small targeted change, do not perform a large refactor.
- Keep changes minimal, focused and maintainable.
- Ask before expanding scope.

## 4. Mandatory Implementation Workflow

Follow this workflow for every code task:

### Step 1: Inspect

- Inspect the relevant source files.
- Read applicable AGENTS.md files.
- Identify existing implementations, dependencies, types, schemas, tests and related functionality.
- Understand how the requested feature fits into the existing architecture.
- Never start modifying files without understanding the relevant implementation.

### Step 2: Plan

- Identify the exact files that need to change.
- Determine the minimum required implementation.
- Identify risks, dependencies and unknowns.
- Do not create an unnecessarily detailed plan for simple tasks.
- Ask for clarification if a critical requirement cannot be verified.

### Step 3: Implement

- Implement only the requested changes.
- Follow existing project conventions.
- Use strict typing.
- Maintain architectural boundaries.
- Avoid unnecessary dependencies.
- Avoid duplicate implementations.
- Protect existing functionality.
- Ensure sensitive logic remains server-side where required.

### Step 4: Verify

- Run the appropriate tests.
- Run linting.
- Run typechecking.
- Run formatting checks when applicable.
- Run the build when required.
- Verify the actual command output.
- Investigate failures rather than ignoring them.
- Never claim a command passed if it was not executed successfully.

### Step 5: Cleanup

- Review the diff.
- Remove unused imports, variables and unnecessary code introduced by the task.
- Check for duplicated logic.
- Check for unintended file changes.
- Check for accidental secrets or personal data.
- Check for dead code.
- Confirm that the implementation remains within the requested scope.

### Step 6: Report

- Summarize exactly what changed.
- List files changed.
- Show the actual verification commands executed and their results.
- Clearly report failures, limitations and unresolved issues.
- Do not claim completion of unverified work.
- Do not hide errors or failed checks.

# Working Agreement

- Do only what the task lists. No extra features, refactors or dependencies. If something is unclear, ask.
- If a field is missing from a shared type, ask before adding it.
- Never read, edit or print `.env`.
- New environment variables go into `.env.example` as placeholders only.
- Never make real Amazon API calls unless explicitly authorized under the Amazon API mode rules.
- `SPAPI_MODE` defaults to `mock`.
- Never put credentials, tokens or buyer personal data (names, addresses, phones, emails) in code, tests, mock data, logs or commits.
- Use Conventional Commits.
- Ask before:
  - Adding a dependency.
  - Changing the stack.
  - Enabling sandbox or live mode.
  - Touching git history.
  - Performing destructive operations.
  - Making database changes outside the approved migration workflow.
  - Changing security-sensitive configurations.
- Do not bypass these rules to complete a task faster.

# Project Architecture

## Monorepo

- pnpm monorepo.
- Node.js 20+.
- Use pnpm only. Never use npm or yarn.

## Layout

- `apps/web` (`@amazonxbaj/web`): Next.js 16, App Router.
  - Pages and API route handlers live here.
  - There is no separate Express app.
  - Dev port: 3001.
  - Read `apps/web/AGENTS.md` before changing it.
- `apps/worker` (`@amazonxbaj/worker`): background sync process.
  - Long-running jobs belong here.
  - Never run long-running sync jobs inside Next.js page requests.
- `packages/spapi` (`@amazonxbaj/spapi`): the only code allowed to call Amazon SP-API.
- `packages/db` (`@amazonxbaj/db`): PostgreSQL schema, migrations, and repository helpers.
- `packages/shared` (`@amazonxbaj/shared`): shared types and utilities.

## Allowed Imports

- `web` and `worker` may import `db`, `spapi` and `shared`.
- `db` may import only `shared`.
- `spapi` may import `shared` (must not import `db` or `apps/*`).
- `shared` imports no other workspace package.
- Apps never import each other.
- Do not violate workspace dependency boundaries.

# Local Services

- `docker compose up -d` starts Postgres and Redis.
- Postgres is on host port 5433, not 5432.
- Redis is on port 6379.
- `DATABASE_URL` must use port 5433.
- Do not assume services are running.
- Verify service availability when the task requires interacting with them.
- Do not start, stop, reset or destroy services unless the task requires it.

# Commands

Run everything from the repository root.

Use pnpm only.

- `pnpm dev`: web and worker.
- `pnpm lint`
- `pnpm typecheck`
- `pnpm test`
- `pnpm format:check`
- `pnpm build`
- `pnpm --filter @amazonxbaj/spapi test`
- `pnpm --filter @amazonxbaj/spapi smoke`: mock mode only.
- `pnpm db:generate`: generate Drizzle SQL migrations for `packages/db`.
- `pnpm db:migrate`: apply Drizzle migrations to Postgres.
- `pnpm db:seed`: create one seller account named from `SELLER_NAME` (default "My store") if it does not exist.
- `pnpm --filter @amazonxbaj/worker sync:once`: run one orders sync for all seller accounts, then exit.

Do not assume a command exists. Verify package scripts before using unfamiliar commands.

# Definition of Done

A task is not complete until the applicable checks are verified.

## Changes within one package

- Run the affected package tests when available.
- Run `pnpm lint`.
- Run `pnpm typecheck`.

## Changes to shared code

For changes to `packages/shared` or code used by multiple apps:

- Run `pnpm test`.
- Run `pnpm lint`.
- Run `pnpm typecheck`.
- Run `pnpm build`.

## Additional requirements

- New behaviour must have appropriate tests.
- Tests must be meaningful and must not merely assert that code exists.
- Never fabricate test output.
- Never claim tests passed unless they were actually executed and their output verified.
- If tests cannot be run, explain exactly why.
- Do not ignore failing checks without reporting them.
- Do not remove or weaken tests merely to make them pass.
- Do not change test expectations to hide a bug.
- Show the command output or a clear summary of the actual results.

# Amazon SP-API Security Rules

- Amazon SP-API code is server-only.
- Never import `@amazonxbaj/spapi` into a client component.
- Never expose Amazon credentials, tokens or sensitive API configuration to the browser.
- Never use `NEXT_PUBLIC_` for Amazon credentials, tokens or sensitive Amazon API values.
- The `packages/spapi` package is the only workspace package permitted to make Amazon API calls.
- Do not call Amazon SP-API directly from UI components or page rendering.
- The UI must read synchronized data from the database.
- Do not call SP-API while serving a page.
- Do not bypass the worker or established synchronization architecture.

# SP-API Mode Policy

- `SPAPI_MODE` defaults to `mock`.
- Never make real Amazon API calls by default.
- Mock mode must be safe for development and testing.
- Never switch to sandbox or live mode without explicit user authorization.
- Ask before enabling or changing sandbox or live mode.
- Never use real seller credentials for tests.
- Never perform live seller account operations unless explicitly authorized.
- Do not assume sandbox endpoints, capabilities or responses.
- Unknown API behaviours must be verified before implementation.

# Amazon India Marketplace Configuration

- India uses the EU SP-API endpoint:
  `https://sellingpartnerapi-eu.amazon.com`
- India marketplace ID:
  `A21TJRUUN4KGV`
- Read both values from environment configuration.
- Do not hardcode these values elsewhere in the application.
- Do not duplicate marketplace or endpoint configuration.
- Use a single verified configuration source.

# Orders API Rules

- Use Orders API `v2026-01-01`.
- Endpoint path:
  `/orders/2026-01-01/orders`
- Orders API v0 is deprecated. Never use it.
- `searchOrders` requires exactly one of:
  - `createdAfter`
  - `lastUpdatedAfter`
- Never provide both simultaneously.
- Any `createdBefore` or `lastUpdatedBefore` value must be at least 2 minutes in the past.
- For the next page, resend the same parameters except:
  - `maxResultsPerPage`
  - `includedData`
- Pagination tokens expire after 24 hours.
- Handle pagination carefully.
- Do not assume order fields exist if they are not verified.
- Preserve raw API payloads when data fields or schemas are uncertain.
- Do not fabricate order statuses or business interpretations.

# Worker Sync Rules

- Never request `BUYER` or `RECIPIENT` in `includedData`.
- The sync cursor moves only after a fully successful run (every page fetched, every order saved).
- Sync is idempotent: re-running it must leave the same rows.

# Amazon Finances API Rules

- Use Finances API `v2024-06-19`.
- Use `listTransactions`.
- Filter transactions using:
  `relatedIdentifierName=ORDER_ID`
- Never use the v0 `listFinancialEvents*` operations.
- Finances data may lag up to 48 hours.
- Missing or delayed financial data must be displayed as pending, not zero.
- Do not assume transactions are complete immediately after an order.
- Do not invent transaction categories, fee names or refund classifications.
- Preserve raw API payloads when the mapping is not verified.

# API Request Rules

- Every SP-API request requires a `user-agent` header.
- Every SP-API request requires an LWA access token.
- There is no AWS request signing.
- Do not invent request headers, authorization requirements or API parameters.
- Verify requirements against official documentation.
- Handle errors without exposing sensitive information.
- Do not log credentials, tokens, personal information or sensitive payloads.

# Rate Limiting

- Rate limits are shared by web and worker for the entire seller account.
- Never make SP-API calls while serving pages.
- UI reads synchronized data from the database.
- Default `searchOrders` limit: 0.0056 requests per second.
- Default burst: 20.
- Do not bypass rate limits.
- Do not independently create competing rate-limit mechanisms for web and worker.
- Rate-limit handling must respect the shared seller-account limit.
- Do not assume undocumented rate limits.

# Financial Data Policy

- Currency is INR.
- Orders API amounts are returned as strings.
- Finances API amounts are returned as numbers.
- Never perform floating-point arithmetic on money.
- Convert money into integer paise or use a suitable decimal type at the boundary.
- Avoid rounding money prematurely.
- Clearly distinguish gross amount, fees, tax, refund, adjustment and net settlement only when the definitions are verified.
- Never invent financial calculations or accounting interpretations.
- Verify financial formulas before implementing them.
- Financial calculations must have tests covering rounding and precision.
- Financial data must not silently default to zero when missing.
- Distinguish zero, missing, delayed, unavailable and pending data.

# GST, TCS and TDS Policy

- Do not guess Indian GST rules.
- Do not invent GST rates, tax categories, taxable values or exemption rules.
- Do not guess Amazon TCS or TDS field names.
- Do not assume tax treatment based on product names.
- Verify tax rules against authoritative documentation or user-provided confirmed rules.
- Clearly distinguish tax information retrieved from Amazon from calculated or derived tax information.
- Do not implement unverified tax calculations.
- Ask before hardcoding unconfirmed tax fields or tax logic.

# Timestamp Policy

- Timestamps are ISO 8601 UTC.
- Display timestamps in `Asia/Kolkata`.
- Do not assume the server timezone is India.
- Convert timestamps explicitly.
- Avoid ambiguous date formats.
- Use consistent timezone handling across web, worker and shared packages.

# Data Privacy

- Never put buyer personal data in code, tests, mock data, logs, commits or screenshots.
- Never use real buyer data as test fixtures.
- Do not expose sensitive order data unnecessarily.
- Do not log complete API payloads if they may contain personal or sensitive information.
- Redact sensitive information from error logs and diagnostics.
- Never read, edit, print, commit or expose `.env`.
- Never expose access tokens, refresh tokens, credentials or secrets.
- Use placeholders in examples.
- Protect sensitive information in UI, API responses and logs.

# Database Policy

- Schema changes only through generated migrations (`pnpm db:generate`); never edit an applied migration.
- Do not modify database schema directly without an approved migration.
- Do not perform destructive database operations without explicit approval.
- Do not drop, truncate, reset or delete data without explicit authorization.
- Verify the database environment before running migrations.
- Do not assume production, development or test database identity.
- Do not run destructive migration commands blindly.
- Keep migrations focused and reversible where practical.
- Verify migrations using the existing project migration workflow.

# Dependencies Policy

- Do not add dependencies without asking.
- Do not replace existing libraries without approval.
- Do not upgrade major versions without approval.
- Do not add dependencies for functionality already supported by the existing stack.
- Do not add unnecessary development dependencies.
- Ask before modifying dependency architecture.
- `pnpm-lock.yaml` may only be changed through pnpm commands.

# Git Policy

- Use Conventional Commits.
- Ask before touching git history.
- Never force push.
- Never reset, rebase, amend, cherry-pick or rewrite history without permission.
- Do not commit secrets or personal data.
- Do not automatically commit changes unless asked.
- Do not discard user changes.
- Inspect the working tree before modifying files.
- Do not overwrite unrelated uncommitted work.
- Keep changes limited to the requested task.
- Review the diff before finishing.
- Report modified files accurately.

# UI and UX Policy

- Preserve existing design conventions.
- Do not redesign unrelated pages.
- Do not add unnecessary UI elements.
- Do not invent financial metrics, statuses or labels.
- UI must reflect actual verified data.
- Missing data must not be misleadingly displayed as zero.
- Clearly indicate loading, pending, empty, error and unavailable states where applicable.
- Avoid unnecessary UI complexity.
- Reuse existing components where appropriate.
- Do not create duplicate components for existing functionality.
- Ensure new UI is consistent with the existing application.
- Style only with the design tokens in `apps/web/src/app/globals.css` and the components in `apps/web/src/components/ui`. Never hardcode colours (hex, rgb, oklch or Tailwind palette classes such as `bg-zinc-50`) in components.
- Display money only through `formatINR` and dates only through `formatDateTime` (`apps/web/src/lib/format.ts`).
- Always show a status as text plus colour (use `StatusBadge`), never colour alone.
- Add a new component only when the existing ones don't fit.

# Error Handling

- Do not silently swallow errors.
- Do not hide failures behind fake successful responses.
- Do not replace errors with misleading default values.
- Do not fabricate API responses in production code.
- Use mock responses only in explicitly permitted mock environments.
- Provide appropriate error handling and user-facing feedback.
- Never expose sensitive internal details in user-facing errors.
- Report errors accurately.

# Testing Policy

- New behaviour ships with tests.
- Tests must cover relevant success cases.
- Tests must cover relevant failure cases.
- Financial calculations must include precision and rounding tests.
- API code must be tested in mock mode.
- Never make real Amazon API calls during tests.
- Do not use real buyer data in tests.
- Do not weaken tests to make implementation pass.
- Do not delete existing tests without a valid reason and approval.
- Do not claim tests passed unless they were actually run.
- Investigate test failures.
- Clearly report skipped tests.

# Not Confirmed Yet — Do Not Guess

The following are not confirmed and must not be hardcoded or assumed:

- India fee names in Finances breakdowns.
- TCS line names.
- TDS line names.
- EU sandbox URL.
- Some item-level tax fields.
- Unverified tax calculation rules.
- Unverified Amazon API fields or behaviours.

Keep raw API payloads when necessary.

Ask before hardcoding or implementing any of these unconfirmed values or behaviours.

# Restricted Files and Operations

- `.env`: never read, edit or print.
- `.next/`: do not edit.
- Build output: do not edit.
- `pnpm-lock.yaml`: change only through pnpm commands.
- Applied database migrations: never edit.
- Database changes: migrations only once the database layer exists.
- Destructive operations: require explicit permission.
- Git history modifications: require explicit permission.
- Sandbox or live mode: require explicit permission.

# Final Checklist

Before declaring any task complete, verify:

- [ ] The requested task was implemented and nothing unnecessary was added.
- [ ] Existing relevant AGENTS.md instructions were followed.
- [ ] No assumptions or unverified business rules were introduced.
- [ ] No unnecessary dependencies were added.
- [ ] No dead code was introduced.
- [ ] No unnecessary files were created.
- [ ] No unrelated files were modified.
- [ ] No credentials, tokens or personal data were exposed.
- [ ] Amazon API code remains server-only.
- [ ] SP-API mode remains mock unless explicitly authorized.
- [ ] Architecture and package boundaries remain intact.
- [ ] Tests were run where applicable.
- [ ] Lint was run where applicable.
- [ ] Typecheck was run where applicable.
- [ ] Build was run where required.
- [ ] Actual command results were verified.
- [ ] Diff was reviewed.
- [ ] Failures and unresolved issues were reported honestly.

# Restricted

- `.env`, `.next/` and build output: do not edit.
- `pnpm-lock.yaml`: change only through pnpm commands.
- Database changes (once the database layer exists): migrations only. Never edit a migration that has been applied.
