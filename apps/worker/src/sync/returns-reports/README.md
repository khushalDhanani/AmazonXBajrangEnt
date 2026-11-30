# returns-reports

## Overview

Returns report ingestion per report type (Reports API, via `@amazonxbaj/spapi` `downloadReport`), with a `report_runs` log, raw report files and a per-type sync cursor.

## Interface

- `run.ts`: `syncAccountReturnsReports`, `syncAllAccountsReturnsReports`, `reportStream(reportType)`, types `ReturnsReportsDeps`, `ReturnsReportsResult`, `ReportTypeResult`, `ReportTypeOutcome` (`ok | not_done | failed | skipped_lease_held | aborted`), `ReturnsReportsClient`.
- `parsers.ts`: `parseMfnReturnRow(raw)` returning `MfnParseResult` (`{ ok: true, row } | { ok: false, reason }`). Unknown columns are kept in `extra`.

## Invariants

- One `report_runs` row per window; the cursor advances only after that window is stored.
- Each report type runs under its own `sync_state` lease (TTL 60 min, renewed after every window); a held lease yields `skipped_lease_held`.
- Start = cursor minus `overlapDays`, or a default lookback when no cursor exists; MFN windows are at most `MFN_RETURNS_MAX_RANGE_DAYS`.
- `dryRun` requests and parses but writes nothing (no runs, files, rows or cursors).
- MFN column names come from an observed India report, not from Amazon docs (unverified).

## Side Effects

- SP-API report calls (rate-limited), Postgres writes: `report_runs`, raw report files, raw rows, returns rows, sync cursors and leases.

## Verification

- Run: `pnpm --filter @amazonxbaj/worker test`
