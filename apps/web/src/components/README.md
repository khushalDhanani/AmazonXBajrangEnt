# src/components

## Overview

App-level React components: shell and navigation, tables, status and state displays, theme and session controls. Built on the primitives in `./ui`.

## Interface

- Shell: `app-shell.tsx`, `navigation.tsx`, `session-controls.tsx`, `theme-provider.tsx`, `theme-toggle.tsx`, `api-health-indicator.tsx`.
- Data views: `orders-table.tsx`, `sku-costs-table.tsx`, `returns-to-mark-table.tsx`, `stat-card.tsx`, `page-header.tsx`, `page-size-select.tsx`, `refresh-button.tsx`.
- States: `empty-state.tsx`, `error-state.tsx`, `table-skeleton.tsx`.
- `status-badge.tsx`: `StatusBadge`, `StatusTone`, `StatusKind`, `StatusPresentation`, `getStatusPresentation`, `ORDER_STATUSES`, `DERIVED_ORDER_STATUSES`, `PACKAGE_STATUSES` - maps `FulfillmentStatus`, `PackageStatusCode` and `DerivedDisplayStatus` to a text label plus `Badge` tone.
- `login-form.tsx`.
- Subdirectories: [./ui/README.md](./ui/README.md) (primitives), [./order-detail/README.md](./order-detail/README.md) (order detail page).

## Invariants

- Status is always rendered as text plus colour through `StatusBadge` -> `ui/badge.tsx:Badge` (`status-badge.tsx`).
- Never import `@amazonxbaj/spapi` here (enforced by the ESLint server-only rule, `src/__tests__/server-only-rule.test.ts`).

## Side Effects

- Client components call only the app's own `/api/*` routes; no direct database or Amazon access: `/api/health` (`api-health-indicator.tsx`), `/api/session/account` and `/api/auth/logout` (`session-controls.tsx`), `/api/auth/login` (`login-form.tsx`), `/api/sku-costs` and `/api/sku-costs/bulk` (`sku-costs-table.tsx`), `/api/order-cost-treatment` (`returns-to-mark-table.tsx`). Order-detail calls are listed in [order-detail](./order-detail/README.md).

## Verification

- Run: `pnpm --filter @amazonxbaj/web test`
