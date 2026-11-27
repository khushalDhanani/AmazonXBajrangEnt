import type { HealthResponse } from "@amazonxbaj/shared";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export function GET(): NextResponse<HealthResponse> {
  return NextResponse.json({ status: "ok" });
}
