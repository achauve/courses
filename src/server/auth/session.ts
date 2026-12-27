/**
 * Single guard of everything the server does on behalf of a member of the
 * household. Every route that reads or writes data goes through
 * `requireSession` first.
 *
 * A session is a random token in an HttpOnly cookie; the server keeps its
 * hash (`auth_sessions`). It lasts 90 days from the last sync and six months
 * at most, and ends when the person signs out, when the same browser signs in
 * again, and when their address leaves the environment.
 */
import type { ClientBase } from "pg";

import { inPoolTransaction, inTransaction } from "@/db/bounded";
import { SYNC_ERRORS } from "@/lib/sync/protocol";
import { answer } from "@/server/http";

import { readMembersOnly, type Member } from "./config";
import { readSessionToken, sessionCookie, sessionEnd } from "./cookies";
import { describeDevice } from "./device";
import { endSession, findSession, renewSession } from "./store";
import { hashToken } from "./tokens";

export interface Session {
  /** Identifier of the account: author of the writes and of the conflicts. */
  userId: string;
  /** First name shown in a conflict mention. */
  displayName: string;
}

export class UnauthenticatedError extends Error {
  /**
   * True only for a session its member disconnected from another device: the
   * device empties itself. Any other refusal locks it, and loses nothing.
   */
  readonly wipe: boolean;

  constructor({ wipe = false }: { wipe?: boolean } = {}) {
    super("No valid session");
    this.name = "UnauthenticatedError";
    this.wipe = wipe;
  }
}

/** The session holds, and has made as many calls as a minute allows. */
export class TooManyCallsError extends Error {
  constructor(
    /** Seconds before the next call may go. */
    readonly retryAfter: number,
  ) {
    super("Too many calls");
    this.name = "TooManyCallsError";
  }
}

/**
 * Calls a session may make in a minute, well above what a device needs: a
 * long queue sent at once, then a sync after every gesture (`rate.pgtest.ts`).
 */
export const CALLS_PER_MINUTE = { push: 120, pull: 240 } as const;

/** The answer of every route to a request the guard refused. */
export function refusedSession(error: UnauthenticatedError): Response {
  return answer(401, {
    error: SYNC_ERRORS.unauthenticated,
    ...(error.wipe ? { wipe: true } : {}),
  });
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

type Db = Pick<ClientBase, "query">;

export interface GuardOptions {
  db?: Db;
  now?: Date;
  members?: Member[];
  /** The route to count the call for; none for those with no pace. */
  counts?: keyof typeof CALLS_PER_MINUTE;
}

/**
 * Returns the session of the request, or throws `UnauthenticatedError`, or
 * `TooManyCallsError` for a session that holds.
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

  const check = (db: Db) => checkSession(db, request, token, options);
  const checked = await (options.db === undefined
    ? inPoolTransaction(check)
    : inTransaction(options.db, check));
  if (checked instanceof Error) throw checked;
  return checked;
}

/**
 * The session of a token, or why it is refused: given back rather than
 * thrown, which would undo what was written on the way (the end of a session,
 * the count of a call).
 */
async function checkSession(
  db: Db,
  request: Request,
  token: string,
  options: GuardOptions,
): Promise<Session | UnauthenticatedError | TooManyCallsError> {
  const now = options.now ?? new Date();
  const { counts } = options;
  const session = await findSession(
    db,
    hashToken(token),
    now,
    counts && { route: counts, perMinute: CALLS_PER_MINUTE[counts] },
  );
  if (session === null) return new UnauthenticatedError();
  if (session.wipeRequested) return new UnauthenticatedError({ wipe: true });

  // Six months after the sign-in, whatever the end the row states.
  const expiresAt = sessionEnd(session.createdAt, now);
  if (expiresAt <= now) return new UnauthenticatedError();

  // An address taken out of the environment loses its sessions at once, and
  // for good: they do not come back with it.
  const members = options.members ?? readMembersOnly();
  const member = members.find((candidate) => candidate.id === session.memberId);
  if (member === undefined) {
    await endSession(db, session.id, now);
    return new UnauthenticatedError();
  }

  // After every reason to refuse the session itself: a device that must lock
  // or empty itself is always told so.
  if (session.retryAfter > 0) return new TooManyCallsError(session.retryAfter);

  // On the last use, not on the end: near the six months, the end no longer
  // moves, and the last use still has to be noted.
  const idle = now.getTime() - session.lastSeenAt.getTime();
  if (idle >= RENEWAL_STEP_MS || !session.isDescribed) {
    await renewSession(db, {
      id: session.id,
      now,
      expiresAt,
      device: describeDevice(request),
      memberIds: members.map(({ id }) => id),
    });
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
