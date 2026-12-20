/**
 * Single guard of everything the server does on behalf of a member of the
 * household. Every route that reads or writes data goes through
 * `requireSession` first.
 *
 * A session is a random token in an HttpOnly cookie; the server keeps its
 * hash (`auth_sessions`). It lasts 90 days from the last sync, ends when the
 * person signs out, and when their address leaves the environment.
 */
import type { ClientBase } from "pg";

import { getPool } from "@/db/pool";

import { readMembersOnly, type Member } from "./config";
import {
  SESSION_LIFETIME_SECONDS,
  readSessionToken,
  sessionCookie,
} from "./cookies";
import { findSession, renewSession } from "./store";
import { hashToken } from "./tokens";

export interface Session {
  /** Identifier of the account: author of the writes and of the conflicts. */
  userId: string;
  /** First name shown in a conflict mention. */
  displayName: string;
}

export class UnauthenticatedError extends Error {
  constructor() {
    super("No valid session");
    this.name = "UnauthenticatedError";
  }
}

/**
 * Identity of the automated tests that call the routes without signing in.
 * Never accepted outside them: see `acceptsTestIdentity`.
 */
export const DEV_SESSION: Session = {
  userId: "0d9f1c1e-7c1b-4f0e-9a3d-5b2f6c8e4a10",
  displayName: "Développement",
};

/**
 * Only in Vitest (a Next.js build forces NODE_ENV=production, `next dev`
 * development), never on a hosting platform, and when the test asks for it.
 */
function acceptsTestIdentity(): boolean {
  return (
    process.env.NODE_ENV === "test" &&
    Boolean(process.env.VITEST) &&
    !process.env.VERCEL_ENV &&
    process.env.AUTH_TEST_IDENTITY === "dev"
  );
}

/** A session is renewed at most once an hour: a sync runs every 30 s. */
const RENEWAL_STEP_MS = 60 * 60 * 1000;

export interface GuardOptions {
  db?: Pick<ClientBase, "query">;
  now?: Date;
  members?: Member[];
}

/**
 * Returns the session of the request, or throws `UnauthenticatedError`.
 * Any other error (the database cannot be reached) is not a refusal: the
 * caller answers that the service is unavailable.
 */
export async function requireSession(
  request: Request,
  options: GuardOptions = {},
): Promise<Session> {
  if (acceptsTestIdentity()) return DEV_SESSION;

  const token = readSessionToken(request);
  if (token === null) throw new UnauthenticatedError();

  const db = options.db ?? getPool();
  const now = options.now ?? new Date();
  const session = await findSession(db, hashToken(token), now);
  if (session === null) throw new UnauthenticatedError();

  // An address taken out of the environment loses its sessions at once.
  const members = options.members ?? readMembersOnly();
  const member = members.find((candidate) => candidate.id === session.memberId);
  if (member === undefined) throw new UnauthenticatedError();

  const renewedUntil = new Date(
    now.getTime() + SESSION_LIFETIME_SECONDS * 1000,
  );
  if (renewedUntil.getTime() - session.expiresAt.getTime() > RENEWAL_STEP_MS) {
    await renewSession(db, session.id, now, renewedUntil);
  }
  return { userId: member.id, displayName: member.displayName };
}

/**
 * Set-Cookie header that gives the browser 90 more days, for a request that
 * carried a session the guard accepted. Null without one.
 */
export function renewedSessionCookie(request: Request): string | null {
  const token = readSessionToken(request);
  return token === null ? null : sessionCookie(request, token);
}
