import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/login-form";
import { loadAuthConfig, sanitizeRedirectTarget } from "@/server/auth";
import { getServerSession } from "@/server/session";

export const metadata: Metadata = { title: "Sign in · Amazon India Seller Dashboard" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getServerSession();
  const params = await searchParams;
  const rawNext = typeof params.next === "string" ? params.next : undefined;
  const nextPath = sanitizeRedirectTarget(rawNext);
  if (session) {
    redirect(nextPath);
  }

  const configured = loadAuthConfig() !== null;
  return (
    <main className="flex min-h-svh items-center justify-center bg-background p-4">
      <LoginForm configured={configured} nextPath={nextPath} />
    </main>
  );
}
