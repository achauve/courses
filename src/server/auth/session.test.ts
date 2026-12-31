// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import { POST as pull } from "@/app/api/sync/pull/route";
import { POST as push } from "@/app/api/sync/push/route";
import { newId } from "@/lib/model/ids";
import { SYNC_SCHEMA_VERSION } from "@/lib/sync/protocol";
import { createSyncRoutes, type Connect } from "@/server/sync/http";

import {
  DEV_SESSION,
  UnauthenticatedError,
  renewedSessionCookie,
  requireSession,
} from "./session";
import type { GuardOptions } from "./session";
import { hashToken } from "./tokens";

type Db = NonNullable<GuardOptions["db"]>;

const request = (path = "/api/sync/pull", body: unknown = {}) =>
  new Request(`https://courses.example${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

afterEach(() => {
  vi.unstubAllEnvs();
});

const TOKEN = "a".repeat(43);
const MEMBER = {
  id: newId(),
  email: "camille@example.test",
  displayName: "Camille",
};
const NOW = new Date("2026-12-20T10:00:00.000Z");
const DAY = 86_400_000;

const withCookie = (cookie: string) =>
  new Request("https://courses.example/api/sync/pull", {
    method: "POST",
    headers: { cookie },
  });

/**
 * A database that knows one session, expiring at `expiresAt`: opened and last
 * used 90 days before, on a device it already describes.
 */
function fakeDb(expiresAt: Date | null) {
  const lastSeenAt = new Date((expiresAt?.getTime() ?? 0) - 90 * DAY);
  const db = {
    query: vi.fn(async (sql: string, values: unknown[]) => {
      if (sql.includes("from auth_sessions")) {
        const known = values[0] === hashToken(TOKEN) && expiresAt !== null;
        return {
          rows: known
            ? [
                {
                  id: "session-1",
                  member_id: MEMBER.id,
                  created_at: lastSeenAt,
                  last_seen_at: lastSeenAt,
                  device_browser: "safari",
                },
              ]
            : [],
        };
      }
      return { rows: [] };
    }),
  };
  return db as typeof db & Db;
}

/** What was asked of it, without the bounds of each transaction. */
const statementsOf = (db: ReturnType<typeof fakeDb>) =>
  db.query.mock.calls.filter(([sql]) => !/^(begin|commit)\b/.test(sql));

describe("the identity of the automated tests", () => {
  it("is accepted only by Vitest, and only when a test asks for it", async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("AUTH_TEST_IDENTITY", "dev");

    await expect(requireSession(request())).resolves.toEqual(DEV_SESSION);
  });

  it.each([
    ["production", "production"],
    ["development", "development"],
    ["an unknown environment", "staging"],
    ["an empty environment", ""],
    ["no environment at all", undefined],
  ])("is refused in %s, even when asked for", async (_name, environment) => {
    vi.stubEnv("NODE_ENV", environment);
    vi.stubEnv("AUTH_TEST_IDENTITY", "dev");
    const db = fakeDb(null);

    await expect(requireSession(request(), { db })).rejects.toBeInstanceOf(
      UnauthenticatedError,
    );
  });

  it.each([
    ["outside Vitest", { VITEST: "" }],
    ["on a hosting platform", { VERCEL_ENV: "preview" }],
  ])("is refused %s, even with NODE_ENV=test", async (_name, extra) => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("AUTH_TEST_IDENTITY", "dev");
    for (const [name, value] of Object.entries(extra)) vi.stubEnv(name, value);

    await expect(
      requireSession(request(), { db: fakeDb(null) }),
    ).rejects.toBeInstanceOf(UnauthenticatedError);
  });

  it("is refused in tests that do not ask for it", async () => {
    vi.stubEnv("NODE_ENV", "test");

    await expect(
      requireSession(request(), { db: fakeDb(null) }),
    ).rejects.toBeInstanceOf(UnauthenticatedError);
  });
});

describe("requireSession", () => {
  const options = (db: ReturnType<typeof fakeDb>, members = [MEMBER]) => ({
    db,
    now: NOW,
    members,
  });

  it("refuses a request without a session cookie, without asking the database", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const db = fakeDb(new Date(NOW.getTime() + DAY));

    await expect(requireSession(request(), options(db))).rejects.toBeInstanceOf(
      UnauthenticatedError,
    );
    expect(db.query).not.toHaveBeenCalled();
  });

  it("is not fooled by what the request claims", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const db = fakeDb(new Date(NOW.getTime() + DAY));
    const forged = new Request("http://localhost:3000/api/sync/pull", {
      method: "POST",
      headers: {
        host: "localhost:3000",
        cookie: `session=${DEV_SESSION.userId}; courses_session=${DEV_SESSION.userId}`,
        authorization: `Bearer ${TOKEN}`,
        "x-user-id": DEV_SESSION.userId,
        "x-forwarded-host": "localhost",
        "x-node-env": "test",
      },
    });

    await expect(requireSession(forged, options(db))).rejects.toBeInstanceOf(
      UnauthenticatedError,
    );
    expect(db.query).not.toHaveBeenCalled();
  });

  it("looks the session up by the hash of its token, never the token", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const db = fakeDb(new Date(NOW.getTime() + 89 * DAY));

    await expect(
      requireSession(withCookie(`a=b; courses_session=${TOKEN}`), options(db)),
    ).resolves.toEqual({ userId: MEMBER.id, displayName: "Camille" });
    expect(statementsOf(db)).not.toHaveLength(0);
    expect(JSON.stringify(db.query.mock.calls)).not.toContain(TOKEN);
  });

  it("refuses a session the database does not hold (unknown, expired, revoked)", async () => {
    vi.stubEnv("NODE_ENV", "production");

    await expect(
      requireSession(
        withCookie(`courses_session=${TOKEN}`),
        options(fakeDb(null)),
      ),
    ).rejects.toBeInstanceOf(UnauthenticatedError);
  });

  it("refuses the session of an address no longer in the environment", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const db = fakeDb(new Date(NOW.getTime() + DAY));

    await expect(
      requireSession(withCookie(`courses_session=${TOKEN}`), options(db, [])),
    ).rejects.toBeInstanceOf(UnauthenticatedError);
  });

  it("renews the session for 90 days, at most once an hour", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const renewals = (db: ReturnType<typeof fakeDb>) =>
      db.query.mock.calls.filter(([sql]) =>
        sql.includes("update auth_sessions"),
      );

    const old = fakeDb(new Date(NOW.getTime() + 30 * DAY));
    await requireSession(withCookie(`courses_session=${TOKEN}`), options(old));
    expect(renewals(old)).toHaveLength(1);
    expect(renewals(old)[0]![1]).toEqual([
      "session-1",
      NOW,
      new Date(NOW.getTime() + 90 * DAY),
      "unknown",
      "unknown",
      null,
      [MEMBER.id],
    ]);
    // All a sync costs once an hour: finding the session, and this.
    expect(statementsOf(old)).toHaveLength(2);

    const fresh = fakeDb(new Date(NOW.getTime() + 90 * DAY - 60_000));
    await requireSession(
      withCookie(`courses_session=${TOKEN}`),
      options(fresh),
    );
    expect(renewals(fresh)).toHaveLength(0);
    // Any other sync: finding the session, and nothing else.
    expect(statementsOf(fresh)).toHaveLength(1);
  });

  it("lets a database failure through: it is not a refusal", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const db = {
      query: vi.fn(async () => {
        throw new Error("connection refused");
      }),
    } as unknown as Db;

    await expect(
      requireSession(withCookie(`courses_session=${TOKEN}`), {
        db,
        now: NOW,
        members: [MEMBER],
      }),
    ).rejects.toThrow("connection refused");
  });
});

describe("renewedSessionCookie", () => {
  it("gives the same token 90 more days, and nothing without a session", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_URL", "https://courses.example");
    for (const name of ["__Host-courses_session", "courses_session"]) {
      expect(renewedSessionCookie(withCookie(`${name}=${TOKEN}`))).toBe(
        `__Host-courses_session=${TOKEN}; Path=/; Max-Age=7776000; HttpOnly; SameSite=Lax; Secure`,
      );
    }
    expect(renewedSessionCookie(request())).toBeNull();
  });
});

describe("sync routes in production", () => {
  const validBodies = {
    push: {
      schemaVersion: SYNC_SCHEMA_VERSION,
      deviceId: newId(),
      mutations: [],
    },
    pull: { schemaVersion: SYNC_SCHEMA_VERSION, cursor: 0 },
  };

  it.each(["push", "pull"] as const)(
    "%s answers 401 without a session, before reading anything or opening the database",
    async (route) => {
      vi.stubEnv("NODE_ENV", "production");
      const connect = vi.fn<Connect>();
      const routes = createSyncRoutes(connect);
      const incoming = request(`/api/sync/${route}`, validBodies[route]);
      const readBody = vi.spyOn(incoming, "json");

      const response = await routes[route](incoming);

      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "unauthenticated" });
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(readBody).not.toHaveBeenCalled();
      expect(connect).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["push", push],
    ["pull", pull],
  ] as const)(
    "the %s route file itself refuses in production",
    async (route, handler) => {
      vi.stubEnv("NODE_ENV", "production");
      // No database is configured here: reaching it would not answer 401.
      vi.stubEnv("DATABASE_URL", undefined);

      const response = await handler(
        request(`/api/sync/${route}`, validBodies[route]),
      );

      expect(response.status).toBe(401);
    },
  );

  it("refuses a request without a body the same way", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const routes = createSyncRoutes(vi.fn<Connect>());

    const response = await routes.push(
      new Request("https://courses.example/api/sync/push", { method: "POST" }),
    );

    expect(response.status).toBe(401);
  });
});
