import { gunzipSync } from "node:zlib";
import { z } from "zod";

/**
 * Returns report types (Reports API v2021-06-30, "Returns Reports" and "FBA Reports" docs):
 * - MFN: tab-delimited, at most 60 days per request; roles Inventory and Order Tracking and
 *   Direct to Consumer Shipping (Restricted).
 * - FBA: tab-delimited; roles Pricing or Amazon Fulfillment.
 * Neither page states whether the report is available in the India store.
 */
export const RETURNS_REPORT_TYPES = {
  MFN: "GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE",
  FBA: "GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA",
} as const;
export const MFN_RETURNS_MAX_RANGE_DAYS = 60;

/** processingStatus values from the Reports API v2021-06-30 OpenAPI model. */
export const reportSchema = z
  .object({
    reportId: z.string().min(1),
    reportType: z.string(),
    processingStatus: z.enum(["CANCELLED", "DONE", "FATAL", "IN_PROGRESS", "IN_QUEUE"]),
    reportDocumentId: z.string().optional(),
  })
  .passthrough();
export type Report = z.infer<typeof reportSchema>;

export const createReportResponseSchema = z.object({ reportId: z.string().min(1) }).passthrough();

export const reportDocumentSchema = z
  .object({
    reportDocumentId: z.string().min(1),
    url: z.string().url(),
    compressionAlgorithm: z.enum(["GZIP"]).optional(),
  })
  .passthrough();
export type ReportDocument = z.infer<typeof reportDocumentSchema>;

export interface ReportRequest {
  reportType: string;
  marketplaceIds: string[];
  dataStartTime: string;
  dataEndTime: string;
}

/** One data row keyed by the report's own header text, exactly as Amazon sent it. */
export type ReportRow = Record<string, string>;

/**
 * Decodes a downloaded report document: gunzip when `compressionAlgorithm` is GZIP, then decode
 * with the charset from the download's Content-Type (UTF-8 when absent), as the "Retrieve a
 * report" guide describes.
 */
export function decodeReportDocument(
  bytes: Uint8Array,
  compressionAlgorithm: "GZIP" | undefined,
  contentType: string | null,
): string {
  const raw = compressionAlgorithm === "GZIP" ? gunzipSync(bytes) : bytes;
  const charset = /charset=([^;]+)/i.exec(contentType ?? "")?.[1]?.trim() ?? "utf-8";
  return new TextDecoder(charset).decode(raw);
}

/** Parses a tab-delimited flat file whose first line is the header row. */
export function parseTabDelimitedReport(text: string): ReportRow[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const header = lines[0]?.split("\t").map((name) => name.trim()) ?? [];
  if (header.length === 0 || header.every((name) => name === "")) return [];

  return lines
    .slice(1)
    .filter((line) => line.trim() !== "")
    .map((line) => {
      const cells = line.split("\t");
      return Object.fromEntries(header.map((name, index) => [name, cells[index]?.trim() ?? ""]));
    });
}
