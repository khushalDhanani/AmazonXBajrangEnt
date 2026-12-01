export const NOT_AVAILABLE = "Not available";
const EMPTY = "—";
const DISPLAY_TIME_ZONE = "Asia/Kolkata";
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const INTEGER_PATTERN = /^-?\d+$/;

function toPaise(minorUnits: bigint | number | string): bigint {
  if (typeof minorUnits === "bigint") {
    return minorUnits;
  }
  if (typeof minorUnits === "number") {
    if (!Number.isSafeInteger(minorUnits)) {
      throw new RangeError(`Paise must be a safe integer, received ${String(minorUnits)}`);
    }
    return BigInt(minorUnits);
  }
  const trimmed = minorUnits.trim();
  if (!INTEGER_PATTERN.test(trimmed)) {
    throw new RangeError(`Paise must be an integer string, received "${minorUnits}"`);
  }
  return BigInt(trimmed);
}

/** Groups digits the Indian way: the last three, then pairs (1,23,45,678). */
function groupIndian(digits: string): string {
  if (digits.length <= 3) {
    return digits;
  }
  const lastThree = digits.slice(-3);
  const rest = digits.slice(0, -3);
  const pairs = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${pairs},${lastThree}`;
}

/**
 * Formats integer paise as rupees, e.g. 12345678 → "₹1,23,456.78" and -9999 → "-₹99.99".
 * Uses BigInt and string maths only. Throws a RangeError for non-integer input.
 */
export function formatINR(minorUnits: bigint | number | string): string {
  const paise = toPaise(minorUnits);
  const negative = paise < 0n;
  const absolute = negative ? -paise : paise;
  const rupees = groupIndian((absolute / 100n).toString());
  const fraction = (absolute % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}₹${rupees}.${fraction}`;
}

/**
 * Formats an amount stored as minor units with its currency code. Missing data shows as
 * "Not available" (never as zero); only INR is formatted as money.
 */
export function formatStoredAmount(amountMinor: bigint | null, currency: string | null): string {
  if (amountMinor === null || currency === null) {
    return NOT_AVAILABLE;
  }
  if (currency !== "INR") {
    return `${NOT_AVAILABLE} (${currency})`;
  }
  return formatINR(amountMinor);
}

const dateTimeFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: DISPLAY_TIME_ZONE,
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

function parseIso(iso: string): Date {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`Invalid ISO timestamp: "${iso}"`);
  }
  return date;
}

/** Formats an ISO 8601 timestamp in Asia/Kolkata, e.g. "27 Nov 2026, 1:30 pm". */
export function formatDateTime(iso: string): string {
  return dateTimeFormatter.format(parseIso(iso));
}

export type DeadlineTone = "danger" | "warning" | "neutral";

export interface RelativeDeadline {
  label: string;
  tone: DeadlineTone;
}

function wholeUnits(ms: number): string {
  if (ms < HOUR_MS) {
    return "<1h";
  }
  return ms < DAY_MS ? `${Math.floor(ms / HOUR_MS)}h` : `${Math.floor(ms / DAY_MS)}d`;
}

/**
 * Describes a ship-by deadline relative to `now`. Units round down so the time left is
 * never overstated. Overdue → danger, due within 24 hours → warning, later → neutral.
 */
export function formatRelativeDeadline(iso: string, now: Date): RelativeDeadline {
  const remainingMs = parseIso(iso).getTime() - now.getTime();
  if (remainingMs < 0) {
    return { label: `Overdue by ${wholeUnits(-remainingMs)}`, tone: "danger" };
  }
  return {
    label: `Due in ${wholeUnits(remainingMs)}`,
    tone: remainingMs < DAY_MS ? "warning" : "neutral",
  };
}

/** Shows a stored text value as-is, or a dash when it is missing. */
export function formatText(value: string | number | null): string {
  return value === null || value === "" ? EMPTY : String(value);
}

const CODE_ACRONYMS = new Set([
  "ASIN",
  "CGST",
  "COD",
  "FBA",
  "GST",
  "IGST",
  "MFN",
  "SGST",
  "SKU",
  "TCS",
  "TDS",
]);

/**
 * Shows an Amazon code such as `COD_FEES` in sentence case (`COD fees`). Only underscores and
 * letter case change; callers keep the exact code available (for example in a `title`).
 */
export function formatCode(code: string): string {
  return code
    .split("_")
    .filter(Boolean)
    .map((word, index) => {
      if (CODE_ACRONYMS.has(word)) return word;
      if (word === "AMAZON") return "Amazon";
      const lower = word.toLowerCase();
      return index === 0 ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower;
    })
    .join(" ");
}
