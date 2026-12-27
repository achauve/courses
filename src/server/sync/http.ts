/**
 * The two sync routes, as functions of a request. Every request goes through
 * `requireSession` before anything else is read or opened.
 */
import type { ClientBase } from "pg";
import { z } from "zod";

import { inTransaction } from "@/db/bounded";
import { getPool } from "@/db/pool";
import {
  MIN_CLIENT_SCHEMA_VERSION,
  SYNC_ERRORS,
  pullRequestSchema,
  pushRequestSchema,
  type PullResponse,
  type PushResponse,
} from "@/lib/sync/protocol";
import {
  TooManyCallsError,
  UnauthenticatedError,
  refusedSession,
  renewedSessionCookie,
  requireSession,
  type Session,
} from "@/server/auth/session";
import {
  TOO_LARGE,
  answer,
  readJson,
  refuseForeignRequest,
} from "@/server/http";
import {
  note,
  noteFailure,
  withApiLog,
  type ApiFacts,
} from "@/server/observability/api-log";
import { noteSession } from "@/server/observability/session-facts";
import { traceStep } from "@/server/observability/steps";

import { readChanges, recordMember } from "./pull";
import { processPush } from "./push";

export interface Connection {
  client: Pick<ClientBase, "query">;
  release: () => void;
}

/** Opens the connection a request works on. Replaced in tests. */
export type Connect = () => Promise<Connection>;

const connectToPool: Connect = async () => {
  const client = await getPool().connect();
  return { client, release: () => client.release() };
};

/**
 * The largest body read. A full push of the longest mutations a screen can
 * write fits in it (`http.pgtest.ts`): a queue must never be stopped by it.
 */
export const MAX_BODY_BYTES = { push: 2 * 1024 * 1024, pull: 4096 } as const;

const versionSchema = z.object({ schemaVersion: z.number().int() });

/** Who makes the request. Replaced in tests. */
export type Guard = (
  request: Request,
  step: "push" | "pull",
) => Promise<Session>;

/**
 * The numbers of a call for the log, from the request received and the answer
 * sent: nothing is read from the core of the synchronisation. Never a value of
 * a row, only counts.
 */
function pushFacts(
  body: { mutations: readonly unknown[] },
  result: PushResponse,
): ApiFacts {
  const count = (status: string) =>
    result.results.filter((entry) => entry.status === status).length;
  return {
    received: body.mutations.length,
    applied: count("applied"),
    conflicts: count("conflict"),
    rejected: count("rejected"),
  };
}

function pullFacts(body: { cursor: number }, result: PullResponse): ApiFacts {
  const rows = Object.values(result.rows).reduce(
    (total, list) => total + (list?.length ?? 0),
    0,
  );
  return { rows, from: body.cursor, to: result.cursor, more: result.hasMore };
}

/** The numbers of the log, as attributes of the span of the step. */
function describeFacts(facts: ApiFacts): Record<string, number | boolean> {
  const attributes: Record<string, number | boolean> = {};
  for (const [key, value] of Object.entries(facts)) {
    if (typeof value === "number" || typeof value === "boolean") {
      attributes[`app.${key}`] = value;
    }
  }
  return attributes;
}

async function handle<Body, Result>(
  step: "push" | "pull",
  request: Request,
  schema: z.ZodType<Body>,
  connect: Connect,
  guard: Guard,
  run: (
    connection: Connection,
    session: Session,
    body: Body,
  ) => Promise<Result>,
  facts: (body: Body, result: Result) => ApiFacts,
): Promise<Response> {
  let session: Session;
  try {
    session = await traceStep("sync session", () => guard(request, step), {
      isExpected: (error) =>
        error instanceof UnauthenticatedError ||
        error instanceof TooManyCallsError,
    });
  } catch (error) {
    if (error instanceof UnauthenticatedError) {
      return refusedSession(error);
    }
    if (error instanceof TooManyCallsError) {
      const { retryAfter } = error;
      return answer(
        429,
        { error: SYNC_ERRORS.tooManyRequests, retryAfter },
        { "Retry-After": String(retryAfter) },
      );
    }
    noteFailure("Sync: the session cannot be checked", error);
    return answer(503, { error: SYNC_ERRORS.unavailable });
  }
  noteSession(request, session);
  const foreign = refuseForeignRequest(request);
  if (foreign !== null) return foreign;

  const payload = await readJson(request, MAX_BODY_BYTES[step]);
  if (payload === TOO_LARGE) {
    return answer(413, { error: SYNC_ERRORS.tooLarge });
  }
  // The version is read first: a client that is too old may send a request
  // this server no longer understands, and must be told why.
  const version = versionSchema.safeParse(payload);
  if (!version.success) {
    return answer(400, { error: SYNC_ERRORS.invalidRequest });
  }
  note({ schema: version.data.schemaVersion });
  if (version.data.schemaVersion < MIN_CLIENT_SCHEMA_VERSION) {
    return answer(426, {
      error: SYNC_ERRORS.clientTooOld,
      minSchemaVersion: MIN_CLIENT_SCHEMA_VERSION,
    });
  }
  const body = schema.safeParse(payload);
  if (!body.success) return answer(400, { error: SYNC_ERRORS.invalidRequest });

  let connection: Connection;
  try {
    connection = await traceStep("sync connect", connect);
  } catch (error) {
    noteFailure("Sync: the database cannot be reached", error);
    return answer(503, { error: SYNC_ERRORS.unavailable });
  }
  try {
    const result = await traceStep(
      `sync ${step}`,
      () => run(connection, session, body.data),
      { describe: (done) => describeFacts(facts(body.data, done)) },
    );
    try {
      note(facts(body.data, result));
    } catch {
      // The numbers of the log are not worth a failed sync.
    }
    // A sync renews the session: 90 days from now, in the browser too.
    const cookie = renewedSessionCookie(request);
    return answer(200, result, cookie === null ? {} : { "Set-Cookie": cookie });
  } catch (error) {
    noteFailure("Sync: the request failed", error);
    return answer(500, { error: SYNC_ERRORS.unavailable });
  } finally {
    connection.release();
  }
}

export interface SyncRoutes {
  push: (request: Request) => Promise<Response>;
  pull: (request: Request) => Promise<Response>;
}

export function createSyncRoutes(
  connect: Connect = connectToPool,
  guard: Guard = (request, step) => requireSession(request, { counts: step }),
): SyncRoutes {
  return {
    push: withApiLog("sync/push", (request) =>
      handle(
        "push",
        request,
        pushRequestSchema,
        connect,
        guard,
        ({ client }, session, body) =>
          processPush(client, {
            session,
            deviceId: body.deviceId,
            mutations: body.mutations,
          }),
        pushFacts,
      ),
    ),
    pull: withApiLog("sync/pull", (request) =>
      handle(
        "pull",
        request,
        pullRequestSchema,
        connect,
        guard,
        async ({ client }, session, body) => {
          await inTransaction(client, (db) => recordMember(db, session));
          return readChanges(client, body.cursor);
        },
        pullFacts,
      ),
    ),
  };
}
