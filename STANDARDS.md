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
5. Review the final diff.
6. Report changed files, tests, risks and remaining issues.

## Restrictions

- Do not modify unrelated modules.
- Do not delete production data.
- Do not run migrations on production without approval.
- Do not change seller account settings or live Amazon operations without approval.
