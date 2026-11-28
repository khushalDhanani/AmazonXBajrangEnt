import { z } from "zod";

export const SPAPI_MODES = ["mock", "sandbox", "live"] as const;
export type SpApiMode = (typeof SPAPI_MODES)[number];

const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * Amazon.in values from the SP-API docs: store-identifiers lists India as A21TJRUUN4KGV under
 * "Europe, Middle East, India, and Africa", and sp-api-endpoints lists
 * https://sellingpartnerapi-eu.amazon.com (eu-west-1) for Europe "and Amazon India stores".
 */
export const DEFAULT_MARKETPLACE_ID = "A21TJRUUN4KGV";
export const DEFAULT_SP_API_ENDPOINT = "https://sellingpartnerapi-eu.amazon.com";

const optionalNonEmptyString = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().min(1).optional(),
);

function parseOptionalBoolean(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();
  if (normalized === "") return undefined;
  if (normalized === "true" || normalized === "1") return true;
  if (normalized === "false" || normalized === "0") return false;
  return value as unknown as boolean;
}

const spApiEnvSchema = z
  .object({
    NODE_ENV: optionalNonEmptyString,
    SPAPI_MODE: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
      z.enum(SPAPI_MODES).default("mock"),
    ),
    SP_API_ENDPOINT: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
      z.string().url().default(DEFAULT_SP_API_ENDPOINT),
    ),
    MARKETPLACE_ID: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
      z.string().min(1).default(DEFAULT_MARKETPLACE_ID),
    ),
    APP_USER_AGENT: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
      z.string().min(1).default("SellerDashboard/0.1 (Language=TypeScript; Platform=Node)"),
    ),
    SPAPI_TIMEOUT_MS: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
      z.coerce.number().int().positive().default(DEFAULT_TIMEOUT_MS),
    ),
    SPAPI_STRICT_SCHEMA: z.preprocess(parseOptionalBoolean, z.boolean().optional()),
    SPAPI_SELLER_ACCOUNT_ID: optionalNonEmptyString,
    SPAPI_SELLER_ID: optionalNonEmptyString,
    REDIS_URL: optionalNonEmptyString,
    LWA_CLIENT_ID: optionalNonEmptyString,
    LWA_CLIENT_SECRET: optionalNonEmptyString,
    SP_API_REFRESH_TOKEN: optionalNonEmptyString,
  })
  .superRefine((data, ctx) => {
    if (data.SPAPI_MODE !== "mock") {
      if (!data.LWA_CLIENT_ID) {
        ctx.addIssue({
          code: "custom",
          path: ["LWA_CLIENT_ID"],
          message: "LWA_CLIENT_ID is required when SPAPI_MODE is not mock",
        });
      }
      if (!data.LWA_CLIENT_SECRET) {
        ctx.addIssue({
          code: "custom",
          path: ["LWA_CLIENT_SECRET"],
          message: "LWA_CLIENT_SECRET is required when SPAPI_MODE is not mock",
        });
      }
      if (!data.SP_API_REFRESH_TOKEN) {
        ctx.addIssue({
          code: "custom",
          path: ["SP_API_REFRESH_TOKEN"],
          message: "SP_API_REFRESH_TOKEN is required when SPAPI_MODE is not mock",
        });
      }
    }
  });

export interface SpApiConfig {
  mode: SpApiMode;
  endpoint: string;
  marketplaceId: string;
  userAgent: string;
  timeoutMs: number;
  strictSchema: boolean;
  sellerAccountId: string;
  /** Amazon seller ID (merchant token) for the Listings Items API path; never returned by SP-API. */
  sellerId?: string;
  redisUrl?: string;
  lwaClientId?: string;
  lwaClientSecret?: string;
  refreshToken?: string;
}

/** Placeholder values from .env.example that are not a real seller ID. */
export const SELLER_ID_PLACEHOLDERS: readonly string[] = ["your_merchant_token"];

/**
 * Returns why SPAPI_SELLER_ID cannot be used, or null when it can. The Listings Items API docs
 * describe `sellerId` only as "A selling partner identifier, such as a merchant account or vendor
 * code" and state no format, so only missing, empty and placeholder values are rejected. The
 * message never contains the value.
 */
export function sellerIdProblem(config: Pick<SpApiConfig, "sellerId">): string | null {
  if (config.sellerId === undefined || config.sellerId.trim() === "") {
    return "SPAPI_SELLER_ID is not set. Add your Merchant Token from Seller Central > Settings > Account Info to .env.";
  }
  if (SELLER_ID_PLACEHOLDERS.includes(config.sellerId.trim())) {
    return "SPAPI_SELLER_ID is still the .env.example placeholder. Replace it with your Merchant Token from Seller Central > Settings > Account Info.";
  }
  return null;
}

/**
 * Validates and loads SP-API configuration from environment variables.
 */
export function loadSpApiConfig(
  env: Record<string, string | undefined> = process.env,
): SpApiConfig {
  const parsed = spApiEnvSchema.parse(env);
  const defaultStrictSchema = parsed.NODE_ENV !== "production";

  return {
    mode: parsed.SPAPI_MODE,
    endpoint: parsed.SP_API_ENDPOINT,
    marketplaceId: parsed.MARKETPLACE_ID,
    userAgent: parsed.APP_USER_AGENT,
    timeoutMs: parsed.SPAPI_TIMEOUT_MS,
    strictSchema: parsed.SPAPI_STRICT_SCHEMA ?? defaultStrictSchema,
    sellerAccountId: parsed.SPAPI_SELLER_ACCOUNT_ID ?? parsed.MARKETPLACE_ID,
    sellerId: parsed.SPAPI_SELLER_ID,
    redisUrl: parsed.REDIS_URL,
    lwaClientId: parsed.LWA_CLIENT_ID,
    lwaClientSecret: parsed.LWA_CLIENT_SECRET,
    refreshToken: parsed.SP_API_REFRESH_TOKEN,
  };
}
