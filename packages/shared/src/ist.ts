/** India Standard Time has a fixed +05:30 offset (no daylight saving). */
export const IST_OFFSET = "+05:30";
export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** Start of a calendar day in Asia/Kolkata, as a UTC instant (`YYYY-MM-DD`). */
export function istDayStart(date: string): Date {
  return new Date(`${date}T00:00:00${IST_OFFSET}`);
}

/** Parses `YYYY-MM-DD` as a calendar day in Asia/Kolkata; rejects impossible dates. */
export function parseIstDay(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`Invalid date "${value}": expected YYYY-MM-DD`);
  }
  const date = istDayStart(value);
  const roundTrip = new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
  if (Number.isNaN(date.getTime()) || roundTrip !== value) {
    throw new Error(`Invalid date "${value}"`);
  }
  return date;
}
