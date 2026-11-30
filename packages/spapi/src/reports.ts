import { gunzipSync } from "node:zlib";
import { z } from "zod";

/**
 * Returns report types (Reports API v2021-06-30, "Returns reports" and "FBA reports" docs, read
 * on developer-docs.amazon/sp-api):
 * - Seller-fulfilled (MFN) returns reports exclude FBA returns and returnless refunds, allow at
 *   most 60 days per request, and need Inventory and Order Tracking and Direct to Consumer
 *   Shipping (Restricted); the Prime and flat-file SKU return attribute reports also need
 *   Pricing. The docs do not state India availability; the flat file works for this account.
 * - FBA: customer returns and reimbursements need Pricing and Amazon Fulfillment; replacements
 *   need Amazon Fulfillment ("NA and Amazon IN stores").
 */
export const RETURNS_REPORT_TYPES = {
  MFN: "GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE",
  FBA: "GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA",
} as const;

/** Optional seller-fulfilled returns reports (stored raw; enabled by configuration). */
export const OPTIONAL_MFN_RETURNS_REPORT_TYPES = [
  "GET_XML_RETURNS_DATA_BY_RETURN_DATE",
  "GET_XML_MFN_PRIME_RETURNS_REPORT",
  "GET_CSV_MFN_PRIME_RETURNS_REPORT",
  "GET_XML_MFN_SKU_RETURN_ATTRIBUTES_REPORT",
  "GET_FLAT_FILE_MFN_SKU_RETURN_ATTRIBUTES_REPORT",
] as const;

/** FBA returns-related reports (stored raw until a real report with data is seen). */
export const FBA_RETURNS_REPORT_TYPES = [
  "GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA",
  "GET_FBA_FULFILLMENT_CUSTOMER_SHIPMENT_REPLACEMENT_DATA",
  "GET_FBA_REIMBURSEMENTS_DATA",
] as const;
export const MFN_RETURNS_MAX_RANGE_DAYS = 60;

/** processingStatus values in the Reports API v2021-06-30 model; anything else is kept as sent. */
export const REPORT_PROCESSING_STATUSES = [
  "CANCELLED",
  "DONE",
  "FATAL",
  "IN_PROGRESS",
  "IN_QUEUE",
] as const;
export const REPORT_IN_PROGRESS_STATUSES: readonly string[] = ["IN_PROGRESS", "IN_QUEUE"];

export const reportSchema = z
  .object({
    reportId: z.string().min(1),
    reportType: z.string(),
    // A status outside the documented list is recorded, never a parse failure.
    processingStatus: z.string().min(1),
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
 * with `forcedCharset` if given, else the charset from the download's Content-Type (as the
 * "Retrieve a report" guide describes), else strict UTF-8 with a windows-1252 fallback (flat
 * files are not always UTF-8). Returns the text and the charset used.
 */
export function decodeReportBytes(
  bytes: Uint8Array,
  compressionAlgorithm: "GZIP" | undefined,
  contentType: string | null,
  forcedCharset?: string,
): { text: string; charset: string } {
  const raw = compressionAlgorithm === "GZIP" ? gunzipSync(bytes) : bytes;
  const declared = forcedCharset?.trim() || /charset=([^;]+)/i.exec(contentType ?? "")?.[1]?.trim();
  if (declared) {
    return { text: new TextDecoder(declared).decode(raw), charset: declared.toLowerCase() };
  }
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(raw), charset: "utf-8" };
  } catch {
    return { text: new TextDecoder("windows-1252").decode(raw), charset: "windows-1252" };
  }
}

/** Decodes a downloaded report document to text (see `decodeReportBytes`). */
export function decodeReportDocument(
  bytes: Uint8Array,
  compressionAlgorithm: "GZIP" | undefined,
  contentType: string | null,
): string {
  return decodeReportBytes(bytes, compressionAlgorithm, contentType).text;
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
