# AmazonXBajrangEnt Development Rules

## Project safety

- Read relevant files, callers and existing patterns before changing code.
- Never make unrelated changes.
- Never expose seller credentials, tokens, customer data or sensitive order information.
- Never call live Amazon APIs or perform production operations without explicit approval.

## Amazon business priorities

1. Amazon SP-API reliability.
2. Order synchronization and recovery.
3. Finance, refunds and returns accuracy.
4. GST calculations and reporting.
5. Seller and marketplace data isolation.
6. Security and backup/recovery.

## Implementation

- Prefer the smallest complete solution.
- Reuse existing code, libraries and patterns.
- Preserve existing functionality and error handling.
- Validate API inputs and responses.
- Prevent silent data loss.
- Review database migrations carefully.
- Add tests for non-trivial changes.

## Workflow

1. EGM designs and reviews major features.
2. I approve specifications before implementation.
3. Ponytail guides safe implementation.
4. Run relevant tests after implementation.
5. Rebuild and restart any running Docker application containers (`docker compose up -d --build <service>`) whenever code affecting them changes, and verify they are healthy.
6. Review the final diff.
7. Report changed files, tests, risks and remaining issues.

## Restrictions

- Do not modify unrelated modules.
- Do not delete production data.
- Do not run migrations on production without approval.
- Do not change seller account settings or live Amazon operations without approval.
- Never create report, audit, plan, or general documentation `.md` files in the repository root or arbitrary directories; place all such files under `docs/` (only `README.md`, `AGENTS.md`, `STANDARDS.md`, and package/module `README.md`/`AGENTS.md` files may live outside `docs/` when explicitly required).

## Zero-assumption and zero-dead-code rules

### 1. No assumptions

- Never assume how a function, API, database, module or business rule behaves.
- Verify behaviour from the actual source code, schema, tests, official documentation or runtime evidence.
- If something cannot be verified, stop and ask.
- Clearly distinguish verified facts from hypotheses.
- Never invent requirements, data, API fields, business logic or expected behaviour.

### 2. No dead code

- Do not add unused functions, variables, imports, constants, classes, types, files, dependencies or unreachable branches.
- Do not create abstractions without an actual use case.
- Every new function or module must have a concrete caller or justified purpose.
- Remove dead code introduced by your change only when safe and within scope.
- Do not leave TODOs, placeholders, stubs, fake implementations or temporary logic unless explicitly approved.

### 3. No unnecessary changes

- Change only what is necessary to solve the approved task.
- Do not refactor unrelated code.
- Reuse existing functions, patterns, types, dependencies and utilities.
- Do not duplicate existing functionality.

### 4. Evidence before implementation

Before changing code:

- Read the relevant files.
- Trace callers and dependencies.
- Inspect relevant database schemas.
- Inspect existing tests.
- Verify the actual behaviour and root cause.
- Identify side effects and compatibility risks.

### 5. Validation

After changing code:

- Check for unused code and imports.
- Check for unreachable or redundant logic.
- Run relevant tests.
- Run lint and typecheck when available.
- Review the final diff.
- Verify every new function and change has a justified purpose.

### 6. Stop conditions

Stop and ask for approval if:

- Requirements are ambiguous.
- The code contradicts documentation.
- A database migration is needed.
- Production data could be affected.
- A live Amazon API operation is required.
- A change affects security, seller isolation, financial calculations, refunds, returns, GST or order integrity in an unexpected way.

### 7. Final report

For every implementation, report:

- Verified root cause.
- Evidence and file references.
- Files changed.
- Why each change is necessary.
- Dead-code/unused-code check.
- Tests and results.
- Remaining uncertainties.
- Risks.

Do not claim zero assumptions unless all relevant assumptions have been explicitly verified.
