/**
 * The connected devices of a member (ticket #220): the list, and
 * disconnecting one or all the others. Behind the guard, like every route
 * that reads or writes for a member; each statement is held to the account
 * and to the cookie of the request, so nobody sees nor ends the session of
 * someone else, and nobody ends their own from here.
 */
import type { ClientBase } from "pg";

import { inPoolTransaction, inTransaction } from "@/db/bounded";
import {
  AUTH_ERRORS,
  disconnectRequestSchema,
  type Devices,
  type Disconnected,
} from "@/lib/auth/protocol";
import { answer, isSameOrigin, readSmallJson } from "@/server/http";
import { noteFailure, withApiLog } from "@/server/observability/api-log";
import { noteSession } from "@/server/observability/session-facts";
import { traceStep } from "@/server/observability/steps";

import { readSessionToken } from "./cookies";
import {
  UnauthenticatedError,
  refusedSession,
  requireSession,
  type Session,
} from "./session";
import { disconnectSessions, listSessions } from "./store";
import { hashToken } from "./tokens";

type Db = Pick<ClientBase, "query">;

export interface DeviceRoutesOptions {
  /** The database of the tests; by default, a connection of the pool. */
  db?: () => Db;
  guard?: (request: Request) => Promise<Session>;
  now?: () => Date;
}

export interface DeviceRoutes {
  list: (request: Request) => Promise<Response>;
  disconnect: (request: Request) => Promise<Response>;
}

const MAX_BODY_BYTES = 1024;

export function createDeviceRoutes(
  options: DeviceRoutesOptions = {},
): DeviceRoutes {
  const { db } = options;
  const bounded = <T>(run: (db: Db) => Promise<T>): Promise<T> =>
    db === undefined ? inPoolTransaction(run) : inTransaction(db(), run);
  const guard = options.guard ?? ((request) => requireSession(request));
  const now = options.now ?? (() => new Date());

  /** The guard first, then the origin; `run` gets whose request it is. */
  async function handle(
    request: Request,
    run: (owner: { memberId: string; tokenHash: string }) => Promise<Response>,
  ): Promise<Response> {
    try {
      const session = await traceStep("auth session", () => guard(request), {
        isExpected: (error) => error instanceof UnauthenticatedError,
      });
      noteSession(request, session);
      if (!isSameOrigin(request)) {
        return answer(403, { error: AUTH_ERRORS.forbiddenOrigin });
      }
      // What the guard accepted; empty for the identity of the tests only.
      const token = readSessionToken(request) ?? "";
      return await run({
        memberId: session.userId,
        tokenHash: hashToken(token),
      });
    } catch (error) {
      if (error instanceof UnauthenticatedError) return refusedSession(error);
      noteFailure("Devices: the request failed", error);
      return answer(503, { error: AUTH_ERRORS.unavailable });
    }
  }

  return {
    list: withApiLog("auth/devices", (request) =>
      handle(request, async (owner) => {
        const devices: Devices = {
          devices: await bounded((db) => listSessions(db, owner, now())),
        };
        return answer(200, devices);
      }),
    ),
    disconnect: withApiLog("auth/disconnect", (request) =>
      handle(request, async (owner) => {
        const body = disconnectRequestSchema.safeParse(
          await readSmallJson(request, MAX_BODY_BYTES),
        );
        if (!body.success) {
          return answer(400, { error: AUTH_ERRORS.invalidRequest });
        }
        const id = "id" in body.data ? body.data.id : null;
        // An identifier that is unknown, over, someone else's or this very
        // session's all get the same: nothing was disconnected.
        const done: Disconnected = {
          disconnected: await bounded((db) =>
            disconnectSessions(db, owner, id, now()),
          ),
        };
        return answer(200, done);
      }),
    ),
  };
}
