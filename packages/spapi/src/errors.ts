import type { z } from "zod";

export interface SpApiErrorDetail {
  code?: string;
  message?: string;
  details?: string;
}

export interface SpApiErrorOptions {
  status: number;
  errors?: SpApiErrorDetail[];
  requestId?: string;
  message?: string;
  cause?: unknown;
}

/**
 * Represents an HTTP or network error returned by Amazon SP-API.
 */
export class SpApiError extends Error {
  readonly status: number;
  readonly errors: SpApiErrorDetail[];
  readonly requestId: string | undefined;

  constructor({ status, errors = [], requestId, message, cause }: SpApiErrorOptions) {
    const firstMessage = errors[0]?.message;
    const resolvedMessage =
      message ??
      (firstMessage
        ? `SP-API request failed with status ${status}: ${firstMessage}`
        : `SP-API request failed with status ${status}`);

    super(resolvedMessage, cause !== undefined ? { cause } : undefined);
    this.name = "SpApiError";
    this.status = status;
    this.errors = errors;
    this.requestId = requestId;
  }
}

export interface SpApiAuthErrorOptions {
  status: number;
  code?: string;
  description?: string;
  requestId?: string;
  message?: string;
}

/**
 * Represents an LWA authentication/token exchange failure (never retried).
 */
export class SpApiAuthError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly description: string | undefined;
  readonly requestId: string | undefined;

  constructor({ status, code, description, requestId, message }: SpApiAuthErrorOptions) {
    const resolvedMessage =
      message ??
      (code
        ? `LWA authentication failed (${status}): ${code}`
        : `LWA authentication failed with status ${status}`);

    super(resolvedMessage);
    this.name = "SpApiAuthError";
    this.status = status;
    this.code = code;
    this.description = description;
    this.requestId = requestId;
  }
}

export interface SpApiTimeoutErrorOptions {
  timeoutMs: number;
  attempt: number;
  requestId?: string;
  cause?: unknown;
}

/**
 * Represents a request that timed out after exhausting retry attempts.
 */
export class SpApiTimeoutError extends Error {
  readonly timeoutMs: number;
  readonly attempt: number;
  readonly requestId: string | undefined;

  constructor({ timeoutMs, attempt, requestId, cause }: SpApiTimeoutErrorOptions) {
    super(
      `SP-API request timed out after ${timeoutMs}ms (attempt ${attempt})`,
      cause !== undefined ? { cause } : undefined,
    );
    this.name = "SpApiTimeoutError";
    this.timeoutMs = timeoutMs;
    this.attempt = attempt;
    this.requestId = requestId;
  }
}

export interface SpApiSchemaErrorOptions {
  requestId?: string;
  issues: z.ZodIssue[];
  message?: string;
}

/**
 * Represents a response payload that failed Zod schema validation in strict mode.
 */
export class SpApiSchemaError extends Error {
  readonly requestId: string | undefined;
  readonly issues: z.ZodIssue[];

  constructor({ requestId, issues, message }: SpApiSchemaErrorOptions) {
    super(message ?? `SP-API response failed schema validation (${issues.length} issue(s))`);
    this.name = "SpApiSchemaError";
    this.requestId = requestId;
    this.issues = issues;
  }
}

/**
 * Represents a client-side parameter validation failure before calling SP-API.
 */
export class SpApiValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpApiValidationError";
  }
}

/** A report finished without a document (FATAL or CANCELLED), or polling gave up. */
export class SpApiReportError extends Error {
  readonly reportId: string;
  readonly processingStatus: string | undefined;

  constructor(reportId: string, processingStatus: string | undefined, message: string) {
    super(message);
    this.name = "SpApiReportError";
    this.reportId = reportId;
    this.processingStatus = processingStatus;
  }
}
