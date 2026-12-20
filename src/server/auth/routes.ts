/**
 * The three sign-in routes, as functions of a request:
 *   - request: an address asks for an email with a link and a code;
 *   - verify: the code (or the link) opens a session;
 *   - sign out: the session ends, on the server too.
 * The refusal of an address is said plainly (the household chose it, see
 * design/README.md); the pace of requests is limited by address and by
 * origin, counted the same way whether the address is allowed or not.
 */
import { randomUUID } from "node:crypto";

import type { ClientBase } from "pg";

import { getPool } from "@/db/pool";
import {
  AUTH_ERRORS,
  CODE_ATTEMPTS,
  CODE_VALIDITY_MINUTES,
  RESEND_DELAY_SECONDS,
  emailSchema,
  signInRequestSchema,
  verifyRequestSchema,
} from "@/lib/auth/protocol";
import { answer, clientAddress, isSameOrigin } from "@/server/http";
import { recordMember } from "@/server/sync/pull";

import {
  AuthConfigError,
  findMemberByEmail,
  normalizeEmail,
  readAuthConfig,
  type AuthConfig,
} from "./config";
import {
  SESSION_LIFETIME_SECONDS,
  clearedSessionCookie,
  readSessionToken,
  sessionCookie,
} from "./cookies";
import { MailError, signInMessage, transportFor, type SendMail } from "./mail";
import {
  AUTH_REQUEST_LOCK,
  consumeChallenge,
  createChallenge,
  createSession,
  deleteChallenge,
  forgetOldRecords,
  revokeSession,
  spendCodeAttempt,
  takeRequestTurn,
  type PaceLimits,
} from "./store";
import {
  hashCode,
  hashToken,
  keyedHash,
  newCode,
  newToken,
  sameHash,
} from "./tokens";

export interface AuthConnection {
  client: Pick<ClientBase, "query">;
  release: () => void;
}

export interface AuthRoutesOptions {
  connect?: () => Promise<AuthConnection>;
  readConfig?: () => AuthConfig;
  /** How emails leave; by default, the transport of the configuration. */
  send?: (config: AuthConfig) => SendMail;
  now?: () => Date;
  limits?: PaceLimits;
}

export const DEFAULT_LIMITS: PaceLimits = {
  resendDelaySeconds: RESEND_DELAY_SECONDS,
  perAddressPerHour: 5,
  perAddressPerDay: 10,
  perOriginPerHour: 20,
};

export interface AuthRoutes {
  request: (request: Request) => Promise<Response>;
  verify: (request: Request) => Promise<Response>;
  signOut: (request: Request) => Promise<Response>;
}

const connectToPool = async (): Promise<AuthConnection> => {
  const client = await getPool().connect();
  return { client, release: () => client.release() };
};

const unavailable = () => answer(503, { error: AUTH_ERRORS.unavailable });

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

export function createAuthRoutes(options: AuthRoutesOptions = {}): AuthRoutes {
  const connect = options.connect ?? connectToPool;
  const readConfig = options.readConfig ?? (() => readAuthConfig());
  const send =
    options.send ?? ((config: AuthConfig) => transportFor(config.transport));
  const now = options.now ?? (() => new Date());
  const limits = options.limits ?? DEFAULT_LIMITS;

  function config(): AuthConfig | null {
    try {
      return readConfig();
    } catch (error) {
      if (!(error instanceof AuthConfigError)) throw error;
      // Names of the variables only: never a value.
      console.error(error.message);
      return null;
    }
  }

  async function withConnection(
    run: (db: AuthConnection["client"]) => Promise<Response>,
  ): Promise<Response> {
    let connection: AuthConnection;
    try {
      connection = await connect();
    } catch (error) {
      console.error("Sign-in: the database cannot be reached", error);
      return unavailable();
    }
    try {
      return await run(connection.client);
    } catch (error) {
      console.error("Sign-in: the request failed", error);
      return unavailable();
    } finally {
      connection.release();
    }
  }

  async function requestEmail(request: Request): Promise<Response> {
    if (!isSameOrigin(request)) {
      return answer(403, { error: AUTH_ERRORS.forbiddenOrigin });
    }
    const body = signInRequestSchema.safeParse(await readJson(request));
    if (!body.success) {
      return answer(400, { error: AUTH_ERRORS.invalidRequest });
    }
    const email = emailSchema.safeParse(body.data.email);
    if (!email.success) {
      return answer(400, { error: AUTH_ERRORS.invalidEmail });
    }
    const address = normalizeEmail(email.data);
    const settings = config();
    if (settings === null) return unavailable();

    return withConnection(async (db) => {
      const at = now();
      const keys = {
        address: keyedHash(settings.secret, "address", address),
        origin: keyedHash(settings.secret, "origin", clientAddress(request)),
      };
      const member = findMemberByEmail(settings, address);
      const challengeId = randomUUID();
      const token = newToken();
      const code = newCode();
      const expiresAt = new Date(at.getTime() + CODE_VALIDITY_MINUTES * 60_000);

      await db.query("begin");
      let wait: number;
      try {
        await db.query("select pg_advisory_xact_lock($1)", [AUTH_REQUEST_LOCK]);
        await forgetOldRecords(db, at);
        // Counted before the address is looked at: the same pace for all.
        wait = await takeRequestTurn(db, keys, at, limits);
        if (wait === 0 && member !== undefined) {
          await createChallenge(db, {
            id: challengeId,
            memberId: member.id,
            linkHash: hashToken(token),
            codeHash: hashCode(settings.secret, challengeId, code),
            attempts: CODE_ATTEMPTS,
            now: at,
            expiresAt,
          });
        }
        await db.query("commit");
      } catch (error) {
        await db.query("rollback");
        throw error;
      }

      if (wait > 0) {
        return answer(
          429,
          { error: AUTH_ERRORS.tooManyRequests, retryAfter: wait },
          { "Retry-After": String(wait) },
        );
      }
      // Refused: nothing is created, nothing leaves.
      if (member === undefined) {
        return answer(403, { error: AUTH_ERRORS.notAllowed });
      }

      // The fragment never reaches a server: no token in any access log.
      const origin = settings.appUrl ?? new URL(request.url).origin;
      const link = `${origin}/connexion#jeton=${token}`;
      try {
        await send(settings)(
          signInMessage({
            to: member.email,
            code,
            link,
            validMinutes: CODE_VALIDITY_MINUTES,
          }),
        );
      } catch (error) {
        await deleteChallenge(db, challengeId);
        console.error(
          error instanceof MailError
            ? error.message
            : "Sign-in: the email could not be sent",
        );
        return unavailable();
      }
      return answer(200, {
        challengeId,
        expiresAt: expiresAt.toISOString(),
        resendAfter: limits.resendDelaySeconds,
      });
    });
  }

  async function verify(request: Request): Promise<Response> {
    if (!isSameOrigin(request)) {
      return answer(403, { error: AUTH_ERRORS.forbiddenOrigin });
    }
    const body = verifyRequestSchema.safeParse(await readJson(request));
    if (!body.success) {
      return answer(400, { error: AUTH_ERRORS.invalidRequest });
    }
    const settings = config();
    if (settings === null) return unavailable();
    const expired = () => answer(410, { error: AUTH_ERRORS.expired });

    return withConnection(async (db) => {
      const at = now();
      let memberId: string | null;
      if ("code" in body.data) {
        const { challengeId, code } = body.data;
        const attempt = await spendCodeAttempt(db, challengeId, at);
        if (attempt === null) return expired();
        const expected = hashCode(settings.secret, challengeId, code);
        if (!sameHash(expected, attempt.codeHash)) {
          return answer(400, {
            error: AUTH_ERRORS.invalidCode,
            attemptsLeft: attempt.attemptsLeft,
          });
        }
        memberId = await consumeChallenge(db, { id: challengeId }, at);
      } else {
        memberId = await consumeChallenge(
          db,
          { linkHash: hashToken(body.data.token) },
          at,
        );
      }
      if (memberId === null) return expired();

      // Taken out of the environment since the email left: no session.
      const member = settings.members.find(
        (candidate) => candidate.id === memberId,
      );
      if (member === undefined) {
        return answer(403, { error: AUTH_ERRORS.notAllowed });
      }

      const token = newToken();
      await createSession(db, {
        id: randomUUID(),
        memberId: member.id,
        tokenHash: hashToken(token),
        now: at,
        expiresAt: new Date(at.getTime() + SESSION_LIFETIME_SECONDS * 1000),
      });
      await recordMember(db, {
        userId: member.id,
        displayName: member.displayName,
      });
      return answer(
        200,
        { email: member.email, displayName: member.displayName },
        { "Set-Cookie": sessionCookie(request, token) },
      );
    });
  }

  async function signOut(request: Request): Promise<Response> {
    if (!isSameOrigin(request)) {
      return answer(403, { error: AUTH_ERRORS.forbiddenOrigin });
    }
    const cleared = { "Set-Cookie": clearedSessionCookie(request) };
    const token = readSessionToken(request);
    if (token === null) return answer(200, {}, cleared);
    return withConnection(async (db) => {
      await revokeSession(db, hashToken(token), now());
      return answer(200, {}, cleared);
    });
  }

  return { request: requestEmail, verify, signOut };
}
