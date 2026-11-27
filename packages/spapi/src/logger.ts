import pino, { type DestinationStream, type Logger } from "pino";

export const REDACTED_PATHS: string[] = [
  "access_token",
  "refresh_token",
  "client_secret",
  "authorization",
  '["x-amz-access-token"]',
  "*.access_token",
  "*.refresh_token",
  "*.client_secret",
  "*.authorization",
  '*["x-amz-access-token"]',
  "headers.authorization",
  'headers["x-amz-access-token"]',
];

export interface CreateSpApiLoggerOptions {
  name?: string;
  level?: string;
  destination?: DestinationStream;
}

/**
 * Creates a structured JSON pino logger with secret/token redaction configured.
 */
export function createSpApiLogger(options: CreateSpApiLoggerOptions = {}): Logger {
  const level = options.level ?? process.env.LOG_LEVEL ?? "info";
  const pinoOptions = {
    name: options.name ?? "spapi",
    level,
    redact: {
      paths: REDACTED_PATHS,
      censor: "[Redacted]",
    },
  };

  return options.destination ? pino(pinoOptions, options.destination) : pino(pinoOptions);
}
