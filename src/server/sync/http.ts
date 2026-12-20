/**
 * The two sync routes, as functions of a request. Every request goes through
 * `requireSession` before anything else is read or opened.
 */
import type { ClientBase } from "pg";
import { z } from "zod";

import { getPool } from "@/db/pool";
import {
  MIN_CLIENT_SCHEMA_VERSION,
  SYNC_ERRORS,
  pullRequestSchema,
  pushRequestSchema,
} from "@/lib/sync/protocol";
import {
  UnauthenticatedError,
  requireSession,
  type Session,
} from "@/server/auth/session";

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

function answer(status: number, body: unknown): Response {
  // Never stored anywhere: the answer depends on who asks and when.
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

/**
 * A browser states where a request comes from: one made by another site with
 * the cookies of this one is refused.
 */
function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin === null) return true;
  const host =
    request.headers.get("x-forwarded-host") ??
    request.headers.get("host") ??
    new URL(request.url).host;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

const versionSchema = z.object({ schemaVersion: z.number().int() });

async function handle<Body>(
  request: Request,
  schema: z.ZodType<Body>,
  connect: Connect,
  run: (
    connection: Connection,
    session: Session,
    body: Body,
  ) => Promise<unknown>,
): Promise<Response> {
  let session: Session;
  try {
    session = await requireSession(request);
  } catch (error) {
    if (error instanceof UnauthenticatedError) {
      return answer(401, { error: SYNC_ERRORS.unauthenticated });
    }
    throw error;
  }
  if (!isSameOrigin(request)) {
    return answer(403, { error: SYNC_ERRORS.forbiddenOrigin });
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return answer(400, { error: SYNC_ERRORS.invalidRequest });
  }
  // The version is read first: a client that is too old may send a request
  // this server no longer understands, and must be told why.
  const version = versionSchema.safeParse(payload);
  if (!version.success) {
    return answer(400, { error: SYNC_ERRORS.invalidRequest });
  }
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
    connection = await connect();
  } catch (error) {
    console.error("Sync: the database cannot be reached", error);
    return answer(503, { error: SYNC_ERRORS.unavailable });
  }
  try {
    return answer(200, await run(connection, session, body.data));
  } catch (error) {
    console.error("Sync: the request failed", error);
    return answer(500, { error: SYNC_ERRORS.unavailable });
  } finally {
    connection.release();
  }
}

export interface SyncRoutes {
  push: (request: Request) => Promise<Response>;
  pull: (request: Request) => Promise<Response>;
}

export function createSyncRoutes(connect: Connect = connectToPool): SyncRoutes {
  return {
    push: (request) =>
      handle(request, pushRequestSchema, connect, ({ client }, session, body) =>
        processPush(client, {
          session,
          deviceId: body.deviceId,
          mutations: body.mutations,
        }),
      ),
    pull: (request) =>
      handle(
        request,
        pullRequestSchema,
        connect,
        async ({ client }, session, body) => {
          await recordMember(client, session);
          return readChanges(client, body.cursor);
        },
      ),
  };
}
