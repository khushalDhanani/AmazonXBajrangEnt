import { listSellerAccounts, type Database, type SellerAccountRef } from "@amazonxbaj/db";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  loadAuthConfig,
  SESSION_COOKIE_NAME,
  verifySessionToken,
  type SessionPayload,
} from "./auth";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ActiveSellerContext {
  accounts: SellerAccountRef[];
  activeAccount: SellerAccountRef | null;
}

export type ApiSellerResolution =
  { ok: true; sellerAccountId: string } | { ok: false; status: 400 | 403; error: string };

/** Reads and verifies the current session cookie, or returns null when unauthenticated. */
export async function getServerSession(): Promise<SessionPayload | null> {
  const cookieStore = await cookies();
  const config = loadAuthConfig();
  if (!config) return null;
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return verifySessionToken(token, config);
}

/** Requires an authenticated session for Server Components, redirecting to /login otherwise. */
export async function requirePageSession(): Promise<SessionPayload> {
  const session = await getServerSession();
  if (!session) {
    redirect("/login");
  }
  return session;
}

/** Requires an authenticated session for Route Handlers; returns null when unauthorized. */
export async function requireApiSession(): Promise<SessionPayload | null> {
  return getServerSession();
}

/**
 * Resolves the active seller account for `session` from the database. Falls back to the first
 * account if the session has no selected account or the previously selected one no longer exists.
 */
export async function resolveActiveSellerAccount(
  db: Database,
  session: SessionPayload,
): Promise<ActiveSellerContext> {
  const accounts = await listSellerAccounts(db);
  if (accounts.length === 0) {
    return { accounts, activeAccount: null };
  }
  const matched = session.sellerAccountId
    ? accounts.find((account) => account.id === session.sellerAccountId)
    : undefined;
  return {
    accounts,
    activeAccount: matched ?? accounts[0] ?? null,
  };
}

/**
 * Like `resolveActiveSellerAccount`, but returns an empty context if the database is unreachable
 * so layouts can still render page-level database error states.
 */
export async function safeResolveSellerAccounts(
  db: Database,
  session: SessionPayload,
): Promise<ActiveSellerContext> {
  try {
    return await resolveActiveSellerAccount(db, session);
  } catch {
    return { accounts: [], activeAccount: null };
  }
}

/**
 * Derives and verifies the target seller account ID for API mutations from the authenticated
 * session. Rejects invalid UUIDs with 400 and mismatched sellerAccountId values with 403.
 */
export async function resolveApiSellerAccount(
  db: Database,
  session: SessionPayload,
  requestedSellerAccountId: unknown,
): Promise<ApiSellerResolution> {
  let requested: string | undefined;
  if (requestedSellerAccountId !== undefined && requestedSellerAccountId !== null) {
    if (
      typeof requestedSellerAccountId !== "string" ||
      !UUID_PATTERN.test(requestedSellerAccountId.trim())
    ) {
      return { ok: false, status: 400, error: "Invalid sellerAccountId" };
    }
    requested = requestedSellerAccountId.trim();
  }

  const { activeAccount } = await resolveActiveSellerAccount(db, session);
  if (!activeAccount) {
    return { ok: false, status: 400, error: "No seller account exists yet" };
  }

  if (requested !== undefined && requested !== activeAccount.id) {
    return { ok: false, status: 403, error: "Seller account does not match active session" };
  }

  return { ok: true, sellerAccountId: activeAccount.id };
}
