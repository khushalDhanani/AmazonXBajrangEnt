import { NextResponse } from "next/server";
import { isHttpsRequest, sessionCookieOptions } from "@/server/auth";

export function POST(request: Request) {
  const response = NextResponse.json({ ok: true });
  response.cookies.set({
    ...sessionCookieOptions(isHttpsRequest(request), 0),
    value: "",
  });
  return response;
}
