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

## 4. Requirement Traceability Policy (strict)

- Before writing code, turn the request and any reference material into a numbered checklist: one line per numbered point, per named file or component, and per listed value (colour, size, variant, status, command, test case).
- A reference that names a file or component (for example "badge.tsx has status colours") is satisfied only when that file or component has the feature. Similar behaviour in a different component does not count.
- Every checklist item ends in exactly one state: done (with `file:line`), deviated (reason and the user's approval), or not done (reason). No item may be left unaccounted for.
- When the request conflicts with an earlier spec, AGENTS.md or STANDARDS.md, list each conflict and ask before implementing. Never resolve it silently.
- Verify every checklist item against the actual files, never from memory. Searches must tolerate formatter line breaks; confirm any "missing" result by reading the file before reporting it.
- After a mechanical replacement (sed, codemod, find-and-replace), search for every remaining form of the pattern, not only the forms you replaced (for example all Tailwind text sizes: `text-xs`, `text-sm`, `text-base`, `text-lg`, `text-xl`, `text-[...]`).
- Never write "complete", "matches the reference" or "nothing is missing" unless the full checklist was verified in this task. The final report includes the checklist with each item's state.

## 5. Mandatory Implementation Workflow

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
- Never put credentials, tokens or buyer personal data (names, addresses, phones, emails) in code, tests, test fixtures, logs or commits.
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
- Never stop processes by name or pattern (`pkill`, `killall`, `pkill -f`). Stop only processes you started, by their PID.
- Before starting a server, check that its port is free. If it is in use (the user may be running `pnpm dev`), use another port and leave the existing process alone.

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
- `pnpm db:check`: compare the migrations in `packages/db/drizzle` with the database; exits 1 and lists any pending ones. `pnpm dev` runs it first.
- `pnpm db:seed`: create one seller account named from `SELLER_NAME` (default "My store") if it does not exist.
- `pnpm --filter @amazonxbaj/worker sync:once`: run one orders sync for all seller accounts, then exit.
- `pnpm e2e`: build the web app, then run the Playwright E2E suite against disposable databases (mock SP-API only).
- `pnpm --filter @amazonxbaj/spapi orders:sync --since <ISO>`: print order summaries from `syncOrders` (mock mode only).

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
- Mock mode must be safe for development and testing. It makes no Amazon calls and returns no orders: there is no built-in sample data.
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
- The EU sandbox endpoint, which covers India, is `https://sandbox.sellingpartnerapi-eu.amazon.com` ([Selling Partner API Sandbox](https://developer-docs.amazon.com/sp-api/docs/sp-api-sandbox)). Sandbox mode still needs explicit approval.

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
- For the next page, resend every parameter of the first request (including `includedData` and `maxResultsPerPage`) plus `paginationToken`. Amazon: "All values in the subsequent request must remain the same as in the first request, with the exception of `maxResultsPerPage` and `includedData`, which may be modified between requests." Pages sent without `includedData` come back without those datasets.
- Pagination tokens expire after 24 hours.
- Handle pagination carefully.
- Do not assume order fields exist if they are not verified.
- Preserve raw API payloads when data fields or schemas are uncertain.
- Do not fabricate order statuses or business interpretations.
- Use the v2026-01-01 values from the OpenAPI model: `fulfilledBy` is `MERCHANT` or `AMAZON` (never v0 `MFN` or `AFN`), and `includedData` must be one of the typed `ORDERS_INCLUDED_DATA_VALUES`. The client rejects `BUYER` and `RECIPIENT`.

# Worker Sync Rules

- Never request `BUYER` or `RECIPIENT` in `includedData`.
- Cursor writes must not move a cursor backwards: `advanceSyncCursor` keeps the later time, and a successful returns run keeps the later of its end and the existing cursor (so a backfill of an older range never rewinds it). A successful orders run sets the cursor to its start time minus `SYNC_OVERLAP_MINUTES`.
- Orders: the cursor moves past a time window only after every page of that window is fetched. A page-limit stop, an SP-API error or a temporary save error (deadlock, lost connection) fails the run and holds the cursor at the end of the last fully fetched window.
- Orders: an order that fails validation or fails to save is recorded in `order_sync_failures`, retried on every run and quarantined after repeated failures; the cursor still moves forward, so one bad order never blocks the stream. Never drop a failed order without recording it.
- Sync is idempotent: re-running it must leave the same rows.

# Returns and Delivery Rules

- The Orders API has no return status. Returns come from the Reports API v2021-06-30 (`createReport`, then poll `getReport`, then `getReportDocument`, then download): `GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE` (MFN, at most 60 days per request) and `GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA` (FBA).
- Roles (Amazon report type pages, listed with commas and no "and" or "or"): MFN lists Inventory and Order Tracking, Direct to Consumer Shipping (Restricted); FBA lists Pricing, Amazon Fulfillment.
- Every report row is saved raw (`raw_payloads`, source `returns_report_<reportType>`). FBA rows are mapped with their documented keys into `order_returns`. MFN flat-file rows are also typed into `returns_mfn` and mapped into `order_returns` by their column names, which match the display names in Amazon's docs and were confirmed against real India report files (`apps/worker/src/sync/returns-reports/parsers.ts`, `apps/worker/src/sync/returns-sync.ts:mapMfnReturnRow`).
- `order_returns` holds one row per return event (unique on seller, fulfillment type, order ID, SKU and return-event ID), so repeat returns add up. The FBA report has no RMA ID or refund amount: keep them null, never zero.
- "Returned" and "Partially returned" are derived at read time; never overwrite `orders.fulfillment_status`. "Delivered" for MERCHANT orders means every package is `DELIVERED`; FBA delivery is "unknown".
- Report documents are GZIP-compressed when `compressionAlgorithm` says so, and decoded with the charset from the download's Content-Type. The presigned URL is not an SP-API endpoint: never send the access token to it.
- `FATAL`, `CANCELLED` and polling timeouts fail the run. Amazon documents `CANCELLED` as an explicit cancellation or an automatic one when there is no data; the status does not say which, so do not treat it as "no data".

# Amazon Finances API Rules

- Use Finances API `v2024-06-19`.
- Use `listTransactions`.
- Filter transactions using:
  `relatedIdentifierName=ORDER_ID`
- `listSummary` may be used, read-only, for Amazon's account-level monthly totals (`fin_summaries`). Show them as Amazon's figures; never feed them into order profit.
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

## Confirmed tax rules

The owner confirmed these profit rules on 2026-12-01. They are implemented in `computeOrderProfit` (`packages/db/src/finance-summary.ts`), with worked examples in `2026-12-01_API_VERIFICATION_REPORT.md`. Ask before changing them.

- R1: TCS that Amazon withholds is claimable against GST, so it is added back to profit, not counted as a cost.
- R2: The GST on each Amazon fee (the fee's `Tax` line) is input tax credit. It lowers GST payable and is not a cost.
- R3: GST paid on purchases (COGS + packing) is input tax credit. Net GST payable = output GST on the sale + fee GST (negative) − purchase GST.
- R4: For a GST-inclusive cost, the included GST is `(COGS + packing) × rate / (1 + rate)`, rounded half up to the paisa.

# Timestamp Policy

- Timestamps are ISO 8601 UTC.
- Display timestamps in `Asia/Kolkata`.
- Do not assume the server timezone is India.
- Convert timestamps explicitly.
- Avoid ambiguous date formats.
- Use consistent timezone handling across web, worker and shared packages.

# Data Privacy

- Never put buyer personal data in code, tests, test fixtures, logs, commits or screenshots.
- No fabricated data outside tests. Application code, mock mode, seeds, the development database and the UI contain only data synced from Amazon; never sample or invented orders, amounts or statuses.
- Synthetic test data lives only in `@amazonxbaj/shared/testing` (`ORDER_FIXTURES`) and inside test folders, marked as synthetic. Lint blocks importing `@amazonxbaj/shared/testing` and `@amazonxbaj/db/testing` from application code.
- Dev-only pages (such as `/design`) that show sample values must label them "Example data".
- Never use real buyer data as test fixtures.
- Do not expose sensitive order data unnecessarily.
- Do not log complete API payloads if they may contain personal or sensitive information.
- Redact sensitive information from error logs and diagnostics.
- Never read, edit, print, commit or expose `.env`.
- Never expose access tokens, refresh tokens, credentials or secrets.
- Use placeholders in examples.
- Protect sensitive information in UI, API responses and logs.

# Schema Change Flow (strict)

A dev server hot-reloads new code instantly, but a migration only exists in the database once it is applied. Code that needs a new table or column breaks the running app until then. E2E cannot catch this: it always builds fresh, fully migrated databases.

Root cause of past failures: the approval was asked at the end of the task, but the running dev server picked up the code the moment it was saved. Code that reads a new column or table must never exist on disk before the development database has it.

For every task that adds or changes a migration, in this order:

1. Plan step: say that the task needs a migration. Check whether a dev server is running (`lsof -nP -iTCP:3001 -sTCP:LISTEN`).
2. Schema first, code second. Change only `schema.ts`, run `pnpm db:generate` and review the SQL. Additive only, unless the user approves otherwise. Do not yet write any query, mapper or UI code that reads the new schema.
3. Ask the user's approval to apply it to the development database now, before step 4. Confirm the target first (database name, `pnpm db:check` output, row counts), run `pnpm db:migrate`, and show `pnpm db:check` before and after. An additive migration is safe for the code already running.
4. Only after step 3 succeeds, write the code that uses the new schema.
5. If the user declines step 3, stop and ask how to proceed. Never write the dependent code while a dev server is running against an unmigrated database. Say plainly that every page or job using the new schema will fail until `pnpm db:migrate` runs.
6. Prove it on disposable databases: the unit tests and E2E (which migrate fresh databases).
7. Real-environment check: request the affected pages from the running dev server (HTTP smoke check: status 200 and no error markers) and report the result.

The guards behind this flow (do not remove them):

- `pnpm dev` runs `pnpm db:check` first and stops if migrations are pending.
- The worker (`index.ts`, `sync:once`) refuses to run when migrations are pending.
- The web server refuses to start when the database is reachable but missing migrations (`src/instrumentation.ts`). An unreachable database only warns, so pages show their error state.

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
- Use only the token type scale (`text-caption`, `text-body`, `text-lead`, `text-title`, `text-heading`, `text-display`). Never use Tailwind's default text sizes (`text-xs` … `text-9xl`) or arbitrary sizes (`text-[11px]`), including in `components/ui`. The one exception is the mobile `text-base` on `ui/input.tsx`, which stops iOS from zooming in on focus.
- Status badges and pills use only the `Badge` tone variants (`success`, `warning`, `danger`, `info`, `neutral`) in `components/ui/badge.tsx`. Never rebuild a badge from `status-*` classes. Other status surfaces (error panels, indicator dots, warning text) may use the `status-*` tokens directly.
- Every new colour, size, radius or shadow is a token in `globals.css` first, and must pass WCAG AA text contrast (4.5:1) in both light and dark themes before use.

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
- API code must be tested without real Amazon calls: mocked HTTP (`fetchFn`) or mock mode.
- Never make real Amazon API calls during tests.
- Do not use real buyer data in tests.
- Do not weaken tests to make implementation pass.
- Do not delete existing tests without a valid reason and approval.
- Do not claim tests passed unless they were actually run.
- Investigate test failures.
- Clearly report skipped tests.

# E2E Testing Policy

End-to-end (E2E) tests drive the running web app in a real browser against a real PostgreSQL database filled with the synthetic test fixtures.

## Status and tooling

- The runner is Playwright (`@playwright/test`, dev dependency of `apps/web`), with Chromium only. Adding browsers or another runner is a dependency change: ask first.
- Run everything with `pnpm e2e` (builds the web app, then runs `playwright test`). CI runs the same command in the `e2e` job, with a PostgreSQL 16 service on port 5433.
- `apps/web/playwright.config.ts` starts one server per data state on dedicated ports: 3101 (seeded with the synthetic `ORDER_FIXTURES`), 3102 (empty: seller account, no orders), 3103 (database unavailable). Each server is started by `apps/web/e2e/support/serve.ts`, which creates and drops its own database. This harness runs as TypeScript directly under Node, so it needs Node 22.18 or later; `.nvmrc` pins the project version.
- Projects: `desktop` (1280×800), `mobile-360` (360×740), `empty-database` and `database-error`. A new test file must be added to a project's `testMatch`, or it will not run.
- HTTP checks (`curl` status codes, rendered HTML) are reported as "HTTP smoke checks", never as E2E tests.
- E2E tests live in `apps/web/e2e/`, and their files end in `.e2e.ts`. They must not match Vitest's `*.test.*` or `*.spec.*` patterns, and must be excluded from the Vitest run, `tsc` build output and the Next.js build.

## Safety

- Run E2E with `SPAPI_MODE=mock` set explicitly in the command. Never rely on `.env` for the mode, and never use sandbox or live mode.
- E2E tests never call Amazon. The seller account comes from the existing `pnpm db:seed` script; orders come only from the synthetic `ORDER_FIXTURES` (`@amazonxbaj/shared/testing`), saved with `saveOrder`.
- Use a disposable database for every run (the `createTestDatabase` pattern from `@amazonxbaj/db/testing`), migrated through the existing workflow and dropped afterwards. Never run E2E against the developer database.
- Never read or print `.env`. Pass the variables a run needs explicitly in the E2E command.
- Start the app on a free, dedicated port. Never reuse, attach to or stop a developer's running server. Stop only the processes the run started, by PID.
- No real buyer data in fixtures, assertions, screenshots, videos or traces. Test artefacts are git-ignored, never committed, and must not contain tokens, credentials or connection strings.

## What E2E must cover

When a change touches a route, the app shell or a user flow, E2E covers:

- Every route in the `(app)` group renders with the expected status. `/design` must return 404 from a production build.
- Critical flows: navigating from the Dashboard to Orders, and from the orders list to an order detail; the disabled navigation items are not links.
- Loading, empty, error and not-found states, including the retry action on the error state.
- Missing money shows as "Not available", never as `₹0.00`. Status always appears as text, not colour alone.
- Timestamps display in Asia/Kolkata while the run uses a non-India machine timezone (for example `TZ=UTC`).
- Keyboard use: the skip link, sidebar and drawer navigation, theme menu and dialogs work without a mouse, with visible focus.
- A 360px-wide viewport (no horizontal page scroll; tables scroll inside their own container) and a desktop viewport.
- Both light and dark themes.

## Test quality

- Select elements by role, label or visible text. Never by CSS class, generated ID or DOM position.
- Never use fixed sleeps. Wait for a condition (an element, a URL, a network response).
- Tests are independent and deterministic: fixed data, no reliance on test order, and an injected or controlled clock for time-relative output such as ship-by deadlines.
- Do not use automatic retries to hide flaky tests. A flaky test is a bug: report it and fix it.
- Confirm every new E2E test fails when the behaviour it covers is broken, before relying on it.
- Break the behaviour in an isolated copy (`git worktree`), never in the working tree while a dev server is running: it hot-reloads the broken code into the developer's app.

## Running and reporting

- Run E2E against a production build (`pnpm build`, then `next start`), not only against `next dev`.
- Report the exact command, the pass, fail and skip counts, and the browser and viewport used.
- If E2E could not run (no runner installed, PostgreSQL unavailable, port conflict), say so and why. Never mark it as passed.

## What E2E does not prove

E2E runs the code against fresh, fully migrated, disposable databases with synthetic data. It cannot detect problems in the real environment, such as a development database that is behind the code (pending migrations), different configuration, or real Amazon data shapes. Passing E2E is necessary, not sufficient. When a task changes the database schema, configuration, environment variables or a data-sync path, also run the real-environment check in the Schema Change Flow and report it separately as an "HTTP smoke check on the dev server".

# Not Confirmed Yet — Do Not Guess

The following are not confirmed and must not be hardcoded or assumed:

- India fee names in Finances breakdowns.
- TCS line names.
- TDS line names.
- Some item-level tax fields.
- Unverified tax calculation rules.
- Unverified Amazon API fields or behaviours.
- Whether the returns reports are available in the India store.
- The `return-date` format in the FBA returns report.

Keep raw API payloads when necessary.

Ask before hardcoding or implementing any of these unconfirmed values or behaviours.

## Seen in this account's data

Found in the development database on 2026-12-01: 659 Finances transactions posted 2026-10-29 to 2026-12-01, and 14 returns report runs. This is what Amazon sent for this one MFN account, not what the docs confirm. Other names may appear later, so the items above stay unconfirmed.

- Fee names (`AmazonFees`, each with `Base` and `Tax` lines): `Commission`, `FixedClosingFee`, `MFNPostageFee` (some with `Tax/IGST` below `Tax`), `RefundCommission`.
- Other breakdown types: `ProductCharges/OurPricePrincipal`, `PromoRebates/OurPriceDiscount`, `Tax/OurPriceTax`, `Tax/OurPriceTaxDiscount`.
- TCS: `TaxCollectedAtSource` with `TCS-IGST`, `TCS-CGST` and `TCS-SGST`.
- TDS: no lines seen.
- Item-level tax: not seen. The worker does not request the `TAX` dataset.
- Returns reports: `GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE` returned `DONE` for all 14 runs (2026-09-30 to 2026-12-01). FBA reports were never requested, so the FBA `return-date` format is still unknown.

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
- [ ] Every request and reference item is on the checklist and marked done (`file:line`), deviated (approved) or not done (reason).
- [ ] Every checklist item was verified against the files in this task, not from memory.
- [ ] `git status` was checked right before the final report, and any changes made outside the task (such as commits during the task) were reported.
- [ ] No process was stopped that the task did not start.
- [ ] For changes to routes, the shell or user flows: E2E was run and reported per the E2E Testing Policy, or reported as not run with the reason.
- [ ] For schema changes: the Schema Change Flow was followed. The migration was applied to the development database with approval (or the user was told exactly what breaks until it is), and `pnpm db:check` plus an HTTP smoke check on the dev server were reported.

# Restricted

- `.env`, `.next/` and build output: do not edit.
- `pnpm-lock.yaml`: change only through pnpm commands.
- Database changes (once the database layer exists): migrations only. Never edit a migration that has been applied.
