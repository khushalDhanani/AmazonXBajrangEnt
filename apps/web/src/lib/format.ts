export const NOT_AVAILABLE = "Not available";
const EMPTY = "—";
const DISPLAY_TIME_ZONE = "Asia/Kolkata";

const dateTimeFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: DISPLAY_TIME_ZONE,
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZoneName: "short",
});

/**
 * Formats an amount stored in integer minor units (paise for INR) without floating-point
 * arithmetic. A missing amount or currency is shown as "Not available", never as zero.
 */
export function formatMinorAmount(amountMinor: bigint | null, currency: string | null): string {
  if (amountMinor === null || currency === null) {
    return NOT_AVAILABLE;
  }

  const formatter = new Intl.NumberFormat("en-IN", { style: "currency", currency });
  const fractionDigits = formatter.resolvedOptions().maximumFractionDigits ?? 0;
  const scale = 10n ** BigInt(fractionDigits);
  const negative = amountMinor < 0n;
  const absolute = negative ? -amountMinor : amountMinor;
  const fraction = (absolute % scale).toString().padStart(fractionDigits, "0");

  const formatted = formatter
    .formatToParts(absolute / scale)
    .map((part) => (part.type === "fraction" ? fraction : part.value))
    .join("");

  return negative ? `-${formatted}` : formatted;
}

/** Formats a UTC timestamp in Asia/Kolkata, e.g. "28 Nov 2026, 00:15 IST". */
export function formatDateTime(value: Date | null): string {
  return value === null ? EMPTY : dateTimeFormatter.format(value);
}

/** Shows a stored text value as-is, or a dash when it is missing. */
export function formatText(value: string | number | null): string {
  return value === null || value === "" ? EMPTY : String(value);
}
