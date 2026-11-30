# @amazonxbaj/shared

## Overview

Shared types and utilities for the monorepo: Orders API v2026-01-01 response types, Asia/Kolkata (IST) day helpers, and health types. Used by `apps/web`, `apps/worker`, `packages/db` and `packages/spapi`. Imports no other workspace package.

## Interface

Entry `.` (`src/index.ts`):

- Health: `HealthStatus` (`"ok" | "down"`), `HealthResponse` (`{ status: "ok" }`).
- IST helpers (`src/ist.ts`):
  - `IST_OFFSET` (`"+05:30"`), `IST_OFFSET_MS` (5.5 hours in ms).
  - `istDayStart(date: string): Date`: start of a `YYYY-MM-DD` day in Asia/Kolkata as a UTC instant. Does not validate.
  - `parseIstDay(value: string): Date`: like `istDayStart`, but throws on a non-`YYYY-MM-DD` string or an impossible date (round-trip check).
- Orders types (`src/orders.ts`): `Order`, `OrderItem`, `OrderItemProduct`, `OrderItemPrice`, `OrderItemFulfillment`, `OrderItemProceeds`, `OrderProceeds`, `ProceedsBreakdown`, `OrderFulfillment`, `FulfillmentStatus`, `OrderPackage`, `OrderPackageStatus`, `PackageStatusCode`, `OrderAlias`, `SalesChannel`, `Money`, `TimeWindow`, `ShipByWindow`, `SearchOrdersResponse`, `SearchOrdersPagination`.
- `ORDERS_RAW_PAYLOAD_SOURCE` (`"orders_v2026_01_01"`): the `raw_payloads` source name for Orders payloads.

Entry `./testing` (`src/testing/order-fixtures.ts`): synthetic, test-only `ORDER_FIXTURES` and `FINANCE_TRANSACTION_FIXTURES`. Lint blocks importing it from application code.

## Invariants

- `Money.amount` is a string (Orders API format); never do float arithmetic on it.
- `FulfillmentStatus` and `PackageStatusCode` are closed unions; do not add values not in the Orders API v2026-01-01 model.
- `OrderFulfillment.fulfilledBy` is typed `string` (v2026-01-01 values are `MERCHANT` / `AMAZON`).
- IST is a fixed +05:30 offset with no daylight saving; the helpers never depend on the machine timezone.
- The package imports no other workspace package.

## Side Effects

- None. Pure types, constants and functions.

## Verification

- Run: `pnpm --filter @amazonxbaj/shared typecheck` and `pnpm --filter @amazonxbaj/shared lint`. The package has no `test` script.
