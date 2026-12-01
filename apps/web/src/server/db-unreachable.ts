const NETWORK_CODES = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "ETIMEDOUT",
  "ECONNRESET",
  "EAI_AGAIN",
]);

/**
 * True when `error` (or its cause chain) says the database cannot be reached at all: a network
 * failure, SQLSTATE class 08 (connection exception), 57P01–57P03 (server shutting down or not
 * accepting connections) or 3D000 (database does not exist). Query errors are not included.
 */
export function isDatabaseUnreachable(error: unknown): boolean {
  for (let current = error, depth = 0; current && depth < 5; depth += 1) {
    if (typeof current !== "object") return false;
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string") {
      if (NETWORK_CODES.has(code)) return true;
      if (code.startsWith("08") || /^57P0[1-3]$/.test(code) || code === "3D000") return true;
    }
    if (current instanceof AggregateError && current.errors.some(isDatabaseUnreachable)) {
      return true;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}
