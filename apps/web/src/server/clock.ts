/**
 * Returns the current server time. In mock mode only, an optional `DASHBOARD_NOW_ISO`
 * override lets E2E tests pin time-relative output such as ship-by deadlines.
 */
export function getServerNow(env: Record<string, string | undefined> = process.env): Date {
  const mode = env.SPAPI_MODE?.trim() || "mock";
  const override = env.DASHBOARD_NOW_ISO?.trim();
  if (mode === "mock" && override) {
    const parsed = new Date(override);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }
  return new Date();
}
