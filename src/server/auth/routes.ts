/**
 * The three sign-in routes, as functions of a request:
 *   - request: an address asks for an email with a link and a code;
 *   - verify: the code (or the link) opens a session;
 *   - sign out: the session ends, on the server too.
 * Nothing tells an address without account from one with an account
 * (ticket #114): the same pace, counted before the address is looked at; the
 * same answer; a challenge all the same, whose code is never sent, so that
 * its tries run out like a wrong code; and the email leaves after the
 * answer, so that its time says nothing either.
 */
import { randomUUID } from "node:crypto";

import { after } from "next/server";

import type { ClientBase } from "pg";

import { beginBounded, inTransaction } from "@/db/bounded";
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
import {
  answer,
  clientOrigin,
  readSmallJson,
  refuseForeignRequest,
} from "@/server/http";
import { note, noteFailure, withApiLog } from "@/server/observability/api-log";
import { deviceOf } from "@/server/observability/session-facts";
import { traceStep } from "@/server/observability/steps";
import { recordMember } from "@/server/sync/pull";

import {
  AuthConfigError,
  findMemberByEmail,
  normalizeEmail,
  readAuthConfig,
  type AuthConfig,
  type Member,
} from "./config";
import {
  clearedPreviousCookie,
  clearedSessionCookies,
  readSessionToken,
  sessionCookie,
  sessionEnd,
} from "./cookies";
import { describeDevice } from "./device";
import {
  MailError,
  newSignInMessage,
  signInMessage,
  transportFor,
  type SendMail,
} from "./mail";
import {
  AUTH_REQUEST_LOCK,
  consumeChallenge,
  createChallenge,
  createSession,
  failureWait,
  forgetOldRecords,
  recordFailure,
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
  /**
   * Runs a task once the answer has left: `after` of Next.js in a route
   * handler. Tests run it themselves.
   */
  defer?: (task: () => Promise<void>) => void;
}

export const DEFAULT_LIMITS: PaceLimits = {
  resendDelaySeconds: RESEND_DELAY_SECONDS,
  perPairPerHour: 5,
  perPairPerDay: 10,
  perAddressPerHour: 10,
  perAddressPerDay: 20,
  perOriginPerHour: 20,
  failuresPerHour: 30,
};

/**
 * The largest body read: an address of 254 characters fits in it, even with
 * each one escaped (six bytes). Signing out reads no body.
 */
export const MAX_BODY_BYTES = 4096;

export interface AuthRoutes {
  request: (request: Request) => Promise<Response>;
  verify: (request: Request) => Promise<Response>;
  signOut: (request: Request) => Promise<Response>;
}

const connectToPool = async (): Promise<AuthConnection> => {
  const client = await getPool().connect();
  return { client, release: () => client.release() };
};

const setCookies = (cookies: string[]) =>
  cookies.map((cookie): [string, string] => ["Set-Cookie", cookie]);

const unavailable = () => answer(503, { error: AUTH_ERRORS.unavailable });

/** The same whatever the limit reached, and whatever the address. */
function throttled(retryAfter: number): Response {
  note({ result: "throttled" });
  return answer(
    429,
    { error: AUTH_ERRORS.tooManyRequests, retryAfter },
    { "Retry-After": String(retryAfter) },
  );
}

const originHash = (request: Request, settings: AuthConfig) =>
  keyedHash(settings.secret, "origin", clientOrigin(request));

export function createAuthRoutes(options: AuthRoutesOptions = {}): AuthRoutes {
  const connect = options.connect ?? connectToPool;
  const readConfig = options.readConfig ?? (() => readAuthConfig());
  const send =
    options.send ?? ((config: AuthConfig) => transportFor(config.transport));
  const now = options.now ?? (() => new Date());
  const limits = options.limits ?? DEFAULT_LIMITS;
  const defer = options.defer ?? after;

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
      connection = await traceStep("auth connect", connect);
    } catch (error) {
      noteFailure("Sign-in: the database cannot be reached", error);
      return unavailable();
    }
    try {
      return await run(connection.client);
    } catch (error) {
      noteFailure("Sign-in: the request failed", error);
      return unavailable();
    } finally {
      connection.release();
    }
  }

  /**
   * Tells the member, and the administrator if there is one, that a device
   * signed in (ticket #255). After the answer, each on its own: a message
   * that fails holds back neither the other nor the sign-in. Its log names
   * the failure, never an address.
   */
  function announceSignIn(
    settings: AuthConfig,
    member: Member,
    signedIn: Pick<Parameters<typeof newSignInMessage>[0], "device" | "at">,
  ): void {
    const { admin } = settings;
    const readers: { to: string; reader: string | null }[] = [
      { to: member.email, reader: null },
    ];
    if (admin !== null && admin.id !== member.id) {
      readers.push({ to: admin.email, reader: admin.displayName });
    }
    const announce = async (reader: (typeof readers)[number]) => {
      try {
        const message = newSignInMessage({
          ...reader,
          ...signedIn,
          member: member.displayName,
        });
        await traceStep("auth notice send", () => send(settings)(message));
      } catch (error) {
        const reason =
          error instanceof MailError
            ? error.reason
            : error instanceof Error
              ? error.name
              : "unknown";
        console.error(
          `Sign-in: the notice of a new sign-in could not be sent (${reason})`,
        );
      }
    };
    defer(async () => {
      await Promise.all(readers.map(announce));
    });
  }

  async function requestEmail(request: Request): Promise<Response> {
    const foreign = refuseForeignRequest(request);
    if (foreign !== null) return foreign;
    const body = signInRequestSchema.safeParse(
      await readSmallJson(request, MAX_BODY_BYTES),
    );
    if (!body.success) {
      note({ result: "invalid" });
      return answer(400, { error: AUTH_ERRORS.invalidRequest });
    }
    const email = emailSchema.safeParse(body.data.email);
    if (!email.success) {
      note({ result: "invalid" });
      return answer(400, { error: AUTH_ERRORS.invalidEmail });
    }
    const address = normalizeEmail(email.data);
    const settings = config();
    if (settings === null) return unavailable();

    return withConnection(async (db) => {
      const at = now();
      const keys = {
        pair: keyedHash(
          settings.secret,
          "pair",
          `${clientOrigin(request)}\0${address}`,
        ),
        address: keyedHash(settings.secret, "address", address),
        origin: originHash(request, settings),
      };
      const member = findMemberByEmail(settings, address);
      const challengeId = randomUUID();
      const token = newToken();
      // Without account, a code nobody has: a token, never six digits, so
      // that no code typed can match it.
      const code = member === undefined ? newToken() : newCode();
      const expiresAt = new Date(at.getTime() + CODE_VALIDITY_MINUTES * 60_000);

      await beginBounded(db);
      let wait: number;
      try {
        await db.query("select pg_advisory_xact_lock($1)", [AUTH_REQUEST_LOCK]);
        await forgetOldRecords(db, at);
        // Counted before the address is looked at: the same pace for all.
        wait = await takeRequestTurn(db, keys, at, limits);
        if (wait === 0) {
          await createChallenge(db, {
            id: challengeId,
            memberId: member?.id ?? null,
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

      if (wait > 0) return throttled(wait);
      // Said by the log only: the answer is the same for every address.
      note({ result: member === undefined ? "not_sent" : "sent" });
      if (member !== undefined) {
        // The fragment never reaches a server: no token in any access log.
        const origin = settings.appUrl ?? new URL(request.url).origin;
        const message = signInMessage({
          to: member.email,
          code,
          link: `${origin}/connexion#jeton=${token}`,
          validMinutes: CODE_VALIDITY_MINUTES,
        });
        const transport = send(settings);
        // After the answer. A failure cannot be shown any more: « Renvoyer »
        // makes up for it. Its log names the failure, never the address.
        defer(async () => {
          try {
            await traceStep("auth mail send", () => transport(message));
          } catch (error) {
            console.error(
              error instanceof MailError
                ? `Sign-in: ${error.message}`
                : `Sign-in: the email could not be sent (${error instanceof Error ? error.name : "unknown"})`,
            );
          }
        });
      }
      return answer(200, {
        challengeId,
        expiresAt: expiresAt.toISOString(),
        resendAfter: limits.resendDelaySeconds,
      });
    });
  }

  async function verify(request: Request): Promise<Response> {
    const foreign = refuseForeignRequest(request);
    if (foreign !== null) return foreign;
    const body = verifyRequestSchema.safeParse(
      await readSmallJson(request, MAX_BODY_BYTES),
    );
    if (!body.success) {
      note({ result: "invalid" });
      return answer(400, { error: AUTH_ERRORS.invalidRequest });
    }
    const settings = config();
    if (settings === null) return unavailable();
    // Out of time, out of tries, already used, or no longer an account.
    const expired = () => {
      note({ result: "expired" });
      return answer(410, { error: AUTH_ERRORS.expired });
    };

    const device = describeDevice(request);
    const done: { signedIn?: { member: Member; at: Date } } = {};

    const openSession = async (
      db: AuthConnection["client"],
      challenge: { id: string } | { linkHash: string },
      at: Date,
    ): Promise<Response> => {
      const memberId = await consumeChallenge(db, challenge, at);
      if (memberId === null) return expired();

      // Taken out of the environment since the email left: no session, and
      // the answer of a code that no longer holds.
      const member = settings.members.find(
        (candidate) => candidate.id === memberId,
      );
      if (member === undefined) return expired();
      const { account } = body.data;
      if (account !== undefined && normalizeEmail(account) !== member.email) {
        note({ result: "other_account" });
        return answer(409, { error: AUTH_ERRORS.otherAccount });
      }

      const token = newToken();
      await createSession(db, {
        id: randomUUID(),
        memberId: member.id,
        tokenHash: hashToken(token),
        now: at,
        expiresAt: sessionEnd(at, at),
        device,
      });
      // The cookie of the new session takes the place of the one before in
      // this browser: nothing could close that one any more.
      const previous = readSessionToken(request);
      if (previous !== null) await revokeSession(db, hashToken(previous), at);
      await recordMember(db, {
        userId: member.id,
        displayName: member.displayName,
      });
      done.signedIn = { member, at };
      note({
        result: "accepted",
        member: member.displayName,
        device: deviceOf(token, settings.secret),
      });
      return answer(
        200,
        { email: member.email, displayName: member.displayName },
        setCookies([
          sessionCookie(request, token),
          ...clearedPreviousCookie(request),
        ]),
      );
    };

    /** Spends a try of a code: null when it is right, else what to answer. */
    const checkCode = async (
      db: AuthConnection["client"],
      { challengeId, code }: { challengeId: string; code: string },
      at: Date,
    ): Promise<Response | null> => {
      const attempt = await spendCodeAttempt(db, challengeId, at);
      if (attempt === null) return expired();
      const expected = hashCode(settings.secret, challengeId, code);
      if (sameHash(expected, attempt.codeHash)) return null;
      note({
        result: attempt.attemptsLeft === 0 ? "too_many_attempts" : "refused",
      });
      return answer(400, {
        error: AUTH_ERRORS.invalidCode,
        attemptsLeft: attempt.attemptsLeft,
      });
    };

    const response = await withConnection(async (connection) => {
      const at = now();
      const origin = originHash(request, settings);
      const open = async (
        db: AuthConnection["client"],
        challenge: { id: string } | { linkHash: string },
      ) => {
        const opened = await openSession(db, challenge, at);
        if (opened.status === 410) await recordFailure(db, origin, at);
        return opened;
      };

      // One call at a time, so that none misses the failure of another.
      const answered = await inTransaction(connection, async (db) => {
        await db.query("select pg_advisory_xact_lock($1)", [AUTH_REQUEST_LOCK]);
        // Before anything else: a call that must wait spends no try.
        const wait = await failureWait(db, origin, at, limits.failuresPerHour);
        if (wait > 0) return throttled(wait);
        if ("token" in body.data) {
          return open(db, { linkHash: hashToken(body.data.token) });
        }
        const refused = await checkCode(db, body.data, at);
        if (refused === null) return { id: body.data.challengeId };
        await recordFailure(db, origin, at);
        return refused;
      });
      if (answered instanceof Response) return answered;
      // A right code: its try stays spent whatever happens next, hence two
      // transactions. If the session cannot be opened, the code is not used
      // up either, nor is a link.
      return inTransaction(connection, (db) => open(db, answered));
    });
    // Once the session is written: not for one the database gave up on.
    if (response.ok && done.signedIn !== undefined) {
      const { member, at } = done.signedIn;
      announceSignIn(settings, member, { device, at });
    }
    return response;
  }

  async function signOut(request: Request): Promise<Response> {
    const foreign = refuseForeignRequest(request);
    if (foreign !== null) return foreign;
    const cleared = setCookies(clearedSessionCookies(request));
    const token = readSessionToken(request);
    if (token === null) return answer(200, {}, cleared);
    // The session is not checked here: an identifier of the device, no name.
    try {
      note({ device: deviceOf(token, readConfig().secret) });
    } catch {
      // The configuration cannot be read: no device, and the call goes on.
    }
    return withConnection(async (db) => {
      await inTransaction(db, (tx) =>
        revokeSession(tx, hashToken(token), now()),
      );
      return answer(200, {}, cleared);
    });
  }

  return {
    request: withApiLog("auth/request", requestEmail),
    verify: withApiLog("auth/verify", verify),
    signOut: withApiLog("auth/logout", signOut),
  };
}
