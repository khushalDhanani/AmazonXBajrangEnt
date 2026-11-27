const INR_INPUT_PATTERN = /^\d+(?:\.\d{1,2})?$/;

export type ParsedInrInput = { ok: true; minor: bigint | null } | { ok: false; error: string };

/**
 * Parses an optional INR rupee input string into integer paise. Blank / null means "not entered"
 * (`null`), which is distinct from `0n`. Never uses floating-point arithmetic.
 */
export function parseInrInput(value: string | null | undefined, label: string): ParsedInrInput {
  if (value === null || value === undefined) {
    return { ok: true, minor: null };
  }
  const trimmed = value.trim();
  if (trimmed === "") {
    return { ok: true, minor: null };
  }
  if (!INR_INPUT_PATTERN.test(trimmed)) {
    return {
      ok: false,
      error: `${label} must be a non-negative INR amount with at most 2 decimal places`,
    };
  }
  const [rupees, paise = ""] = trimmed.split(".");
  return {
    ok: true,
    minor: BigInt(rupees ?? "0") * 100n + BigInt(paise.padEnd(2, "0")),
  };
}

/** Formats integer paise for an editable rupee `<input>`, or empty string when null. */
export function formatPaiseInput(minorUnits: bigint | null): string {
  if (minorUnits === null) return "";
  const rupees = (minorUnits / 100n).toString();
  const paise = (minorUnits % 100n).toString().padStart(2, "0");
  return `${rupees}.${paise}`;
}
