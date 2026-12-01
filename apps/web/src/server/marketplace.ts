/**
 * The readable marketplace name: "Amazon.in" when the order's marketplace is the configured India
 * marketplace (MARKETPLACE_ID, the variable the SP-API config reads), else the raw ID. No
 * marketplace ID is hardcoded here.
 */
export function marketplaceDisplayName(
  marketplaceId: string | null,
  env: Record<string, string | undefined> = process.env,
): string | null {
  if (marketplaceId === null) return null;
  const configured = env.MARKETPLACE_ID?.trim();
  return configured && configured === marketplaceId ? "Amazon.in" : marketplaceId;
}
