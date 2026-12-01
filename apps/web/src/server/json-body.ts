import { NextResponse } from "next/server";
import type { z } from "zod";

/**
 * Reads a JSON request body and validates it with `schema`. On failure returns a 400 response
 * naming the first problem; the caller returns it as is.
 */
export async function parseJsonBody<Schema extends z.ZodType>(
  request: Request,
  schema: Schema,
): Promise<{ ok: true; data: z.infer<Schema> } | { ok: false; response: NextResponse }> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 }),
    };
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      response: NextResponse.json(
        { error: issue?.message ?? "Invalid request body" },
        { status: 400 },
      ),
    };
  }
  return { ok: true, data: parsed.data };
}
