import {
  DEFAULT_MARKETPLACE_ID,
  DEFAULT_SP_API_ENDPOINT,
  loadSpApiConfig,
} from "@amazonxbaj/spapi";

/**
 * Prints facts about SPAPI_SELLER_ID without printing the value (length, first/last 2
 * characters, character classes), plus MARKETPLACE_ID and the SP-API host. Makes no Amazon call.
 */
function yesNo(value: boolean): string {
  return value ? "yes" : "no";
}

function main(): number {
  const config = loadSpApiConfig();
  const raw = process.env.SPAPI_SELLER_ID;
  const lines: string[] = ["SPAPI_SELLER_ID (value not printed):"];
  if (raw === undefined || raw === "") {
    lines.push("  set: no");
  } else {
    lines.push(
      "  set: yes",
      `  length: ${raw.length}`,
      raw.length >= 4
        ? `  first 2 / last 2: ${raw.slice(0, 2)} / ${raw.slice(-2)}`
        : "  first 2 / last 2: not shown (shorter than 4 characters)",
      `  contains whitespace: ${yesNo(/\s/.test(raw))}`,
      `  contains quotes: ${yesNo(/["'`]/.test(raw))}`,
      `  contains newline: ${yesNo(/[\r\n]/.test(raw))}`,
      `  contains non-alphanumeric characters: ${yesNo(/[^A-Za-z0-9]/.test(raw))}`,
      `  all characters upper-case alphanumeric: ${yesNo(/^[A-Z0-9]+$/.test(raw))}`,
    );
  }

  const host = new URL(config.endpoint).host;
  const expectedHost = new URL(DEFAULT_SP_API_ENDPOINT).host;
  const marketplaceOk = config.marketplaceId === DEFAULT_MARKETPLACE_ID;
  const hostOk = host === expectedHost;
  lines.push(
    `MARKETPLACE_ID: ${config.marketplaceId} (${marketplaceOk ? "matches" : "DOES NOT match"} Amazon.in ${DEFAULT_MARKETPLACE_ID})`,
    `SP-API host: ${host} (${hostOk ? "matches" : "DOES NOT match"} the Europe endpoint ${expectedHost} that serves Amazon India)`,
    `SPAPI_MODE: ${config.mode}`,
  );
  console.log(lines.join("\n"));
  return marketplaceOk && hostOk ? 0 : 1;
}

process.exit(main());
