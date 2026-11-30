/**
 * Requests the returns reports for a past range (in windows of at most 60 days) and stores them,
 * exactly like the scheduled run. Safe to re-run: upserts are idempotent.
 *
 *   pnpm --filter @amazonxbaj/worker returns:backfill --from 2026-06-01 --to 2026-11-30 \
 *     --types mfn,fba [--dry-run]
 *
 * --from/--to are Asia/Kolkata calendar days, --to inclusive. --types: mfn (the flat-file
 * returns report plus any RETURNS_OPTIONAL_MFN_REPORTS) and/or fba (FBA customer returns,
 * replacements and reimbursements). --dry-run requests and parses but writes nothing.
 */
import { parseArgs } from "node:util";
import { FBA_RETURNS_REPORT_TYPES, RETURNS_REPORT_TYPES } from "@amazonxbaj/spapi";
import { createWorkerRuntime } from "./runtime.js";
import { istDayRange } from "./sync/orders-backfill.js";

function reportTypesFor(types: string, optionalMfn: readonly string[]): string[] {
  const groups = [
    ...new Set(
      types
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  ];
  const unknown = groups.filter((group) => group !== "mfn" && group !== "fba");
  if (groups.length === 0 || unknown.length > 0) {
    throw new Error("--types must be mfn, fba or mfn,fba");
  }
  return [
    ...(groups.includes("mfn") ? [RETURNS_REPORT_TYPES.MFN, ...optionalMfn] : []),
    ...(groups.includes("fba") ? FBA_RETURNS_REPORT_TYPES : []),
  ];
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      from: { type: "string" },
      to: { type: "string" },
      types: { type: "string", default: "mfn" },
      "dry-run": { type: "boolean", default: false },
    },
    strict: true,
  });
  if (!values.from || !values.to) {
    throw new Error("Pass --from <YYYY-MM-DD> --to <YYYY-MM-DD>");
  }
  const range = istDayRange(values.from, values.to, new Date());
  const runtime = createWorkerRuntime();
  try {
    await runtime.assertSchemaUpToDate();
    const reportTypes = reportTypesFor(values.types, runtime.config.returnsOptionalMfnReports);
    const results = await runtime.runReturnsSync(undefined, {
      reportTypes,
      range: { from: range.start, to: range.end },
      dryRun: values["dry-run"],
    });
    for (const result of results) {
      for (const type of result.reportTypes) {
        console.log(
          `${result.accountId} ${type.reportType}: ${type.outcome}, windows ${type.windows}, ` +
            `rows parsed ${type.rowsParsed}, upserted ${type.rowsUpserted}, skipped ${type.rowsSkipped}` +
            (type.problems.length > 0 ? ` (${type.problems.join("; ")})` : ""),
        );
      }
    }
    const notOk = results.flatMap((r) => r.reportTypes).filter((t) => t.outcome !== "ok");
    return notOk.length > 0 ? 1 : 0;
  } finally {
    await runtime.close();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    console.error(
      `returns:backfill failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  });
