/**
 * How many calls a session may make in a minute (ticket #253): the routes with
 * their real guard, and the engine of the devices.
 */
import "fake-indexeddb/auto";

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  openRuntimeDatabase,
  type RuntimeDatabase,
  type TestDatabase,
} from "@/db/testing";
import { countPendingMutations } from "@/lib/local-db/mutations";
import { createLocalStore } from "@/lib/local-db/store";
import { createTestDb } from "@/lib/local-db/testing";
import { newId } from "@/lib/model/ids";
import { DEFAULT_WRITE_DELAY, createSyncEngine } from "@/lib/sync/engine";
import { SYNC_PATHS, SYNC_SCHEMA_VERSION } from "@/lib/sync/protocol";
import type { Member } from "@/server/auth/config";
import { CALLS_PER_MINUTE, requireSession } from "@/server/auth/session";
import { createSession, disconnectSessions } from "@/server/auth/store";
import { hashToken, newToken } from "@/server/auth/tokens";

import { createSyncRoutes, type Guard, type SyncRoutes } from "./http";
import { SYNC_LOCK } from "./push";
import { ALICE, browserRequest, openSyncDatabase } from "./testing";

type Step = "push" | "pull";

let database: TestDatabase;
let runtime: RuntimeDatabase;
let clock: Date;
let members: Member[];
let token: string;
let routes: SyncRoutes;

const guardOn =
  ({ client }: RuntimeDatabase): Guard =>
  (request, step) =>
    requireSession(request, {
      db: client,
      now: clock,
      members,
      counts: step,
    });

const routesOn = (connection: RuntimeDatabase) =>
  createSyncRoutes(
    async () => ({ client: connection.client, release: () => {} }),
    guardOn(connection),
  );

async function openSession(): Promise<string> {
  const opened = newToken();
  await createSession(database.client, {
    id: newId(),
    memberId: ALICE.userId,
    tokenHash: hashToken(opened),
    now: clock,
    expiresAt: new Date(clock.getTime() + 86_400_000),
    device: { browser: "safari", system: "iphone", installed: true },
  });
  return opened;
}

beforeAll(async () => {
  database = await openSyncDatabase();
  runtime = await openRuntimeDatabase(database);
  routes = routesOn(runtime);
});

afterAll(async () => {
  await runtime.close();
  await database.close();
});

beforeEach(async () => {
  clock = new Date("2026-12-20T20:00:00.000Z");
  members = [
    {
      id: ALICE.userId,
      email: "alice@example.test",
      displayName: ALICE.displayName,
    },
  ];
  await database.client.query("truncate auth_sessions");
  token = await openSession();
});

const later = (seconds: number) => {
  clock = new Date(clock.getTime() + seconds * 1000);
};

function call(step: Step, using = token, on = routes): Promise<Response> {
  const body =
    step === "pull"
      ? { schemaVersion: SYNC_SCHEMA_VERSION, cursor: 0 }
      : {
          schemaVersion: SYNC_SCHEMA_VERSION,
          deviceId: "de51ce00-0000-4000-8000-000000000001",
          mutations: [],
        };
  return on[step](
    browserRequest(SYNC_PATHS[step], {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `courses_session=${using}`,
      },
      body: JSON.stringify(body),
    }),
  );
}

/** The session has made `count` calls in the minute that starts now. */
async function alreadyMade(step: Step, count: number): Promise<void> {
  await database.client.query(
    step === "push"
      ? "update auth_sessions set push_minute_at = $1, push_count = $2"
      : "update auth_sessions set pull_minute_at = $1, pull_count = $2",
    [clock, count],
  );
}

describe("the calls of a session in a minute", () => {
  it("are 120 pushes and 240 pulls", () => {
    expect(CALLS_PER_MINUTE).toEqual({ push: 120, pull: 240 });
  });

  it.each(["push", "pull"] as const)(
    "stop at the limit of %s, until the minute is over, whatever is asked meanwhile",
    async (step) => {
      expect((await call(step)).status).toBe(200);
      await alreadyMade(step, CALLS_PER_MINUTE[step] - 1);
      expect((await call(step)).status).toBe(200);

      later(20);
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const refused = await call(step);
        expect(refused.status).toBe(429);
        expect(refused.headers.get("retry-after")).toBe("40");
        expect(await refused.json()).toEqual({
          error: "too_many_requests",
          retryAfter: 40,
        });
      }
      later(39.5);
      expect((await call(step)).headers.get("retry-after")).toBe("1");

      // Exactly when it was told to.
      later(0.5);
      expect((await call(step)).status).toBe(200);
    },
  );

  it("are counted apart for each route and for each session", async () => {
    const other = await openSession();
    await database.client.query(
      "update auth_sessions set push_minute_at = $1, push_count = $2 where token_hash = $3",
      [clock, CALLS_PER_MINUTE.push, hashToken(token)],
    );

    expect((await call("push")).status).toBe(429);
    expect((await call("pull")).status).toBe(200);
    expect((await call("push", other)).status).toBe(200);
  });

  it("are counted one by one, even at once on several connections", async () => {
    await alreadyMade("pull", CALLS_PER_MINUTE.pull - 10);
    const connections: RuntimeDatabase[] = [];
    for (let i = 0; i < 4; i += 1) {
      connections.push(await openRuntimeDatabase(database));
    }
    try {
      const statuses: number[] = [];
      await Promise.all(
        connections.map(async (connection) => {
          const on = routesOn(connection);
          for (let i = 0; i < 5; i += 1) {
            statuses.push((await call("pull", token, on)).status);
          }
        }),
      );
      expect(statuses.filter((status) => status === 200)).toHaveLength(10);
      expect(statuses.filter((status) => status === 429)).toHaveLength(10);
    } finally {
      for (const connection of connections) await connection.close();
    }
  });

  it("do not make a pull wait for a push of the same session", async () => {
    const pushing = await openRuntimeDatabase(database);
    // Another push holds the lock: the one below is counted, then waits.
    await database.client.query("begin");
    await database.client.query("select pg_advisory_xact_lock($1)", [
      SYNC_LOCK,
    ]);
    try {
      let answered = false;
      const push = call("push", token, routesOn(pushing)).finally(() => {
        answered = true;
      });
      await vi.waitFor(async () => {
        const { rows } = await database.client.query(
          "select 1 from pg_locks where locktype = 'advisory' and not granted and pid = $1",
          [(pushing.client as unknown as { processID: number }).processID],
        );
        expect(rows).toHaveLength(1);
      });

      expect((await call("pull")).status).toBe(200);
      expect(answered).toBe(false);

      await database.client.query("commit");
      expect((await push).status).toBe(200);
    } finally {
      await database.client.query("rollback");
      await pushing.close();
    }
  });

  it("never hide from a device that its session is over", async () => {
    await alreadyMade("pull", CALLS_PER_MINUTE.pull);
    const everyone = members;
    members = [];
    expect((await call("pull")).status).toBe(401);

    // The end of that session was kept: it does not come back with them.
    members = everyone;
    expect((await call("pull")).status).toBe(401);
  });

  it("never hide from a device that it must empty itself", async () => {
    const other = await openSession();
    await alreadyMade("pull", CALLS_PER_MINUTE.pull);
    await disconnectSessions(
      database.client,
      { memberId: ALICE.userId, tokenHash: hashToken(other) },
      null,
      clock,
    );

    const refused = await call("pull");
    expect(refused.status).toBe(401);
    expect(await refused.json()).toEqual({
      error: "unauthenticated",
      wipe: true,
    });
  });
});

describe("a device back from a long time offline", () => {
  const db = createTestDb();
  afterEach(() => db.delete());

  it("sends its whole queue, then syncs after every gesture, and is never held back", async () => {
    let time = clock.getTime() - 86_400_000;
    const store = createLocalStore(db, { now: () => new Date(time) });
    const statuses: Record<Step, number[]> = { push: [], pull: [] };
    const engine = createSyncEngine({
      db,
      fetch: async (input, init) => {
        const step = input === SYNC_PATHS.push ? "push" : "pull";
        const request = browserRequest(String(input), init);
        request.headers.set("cookie", `courses_session=${token}`);
        const response = await routes[step](request);
        statuses[step].push(response.status);
        return response;
      },
    });
    const gesture = async (label: string) => {
      time += 1000;
      await store.categories.create({ label });
    };
    for (let i = 0; i < 1000; i += 1) await gesture(`Hors ligne ${i}`);

    // The clock of the server stands still: all of it in the same minute,
    // with as many syncs as the pause after a gesture lets through.
    await engine.sync();
    const perMinute = Math.ceil(60_000 / DEFAULT_WRITE_DELAY);
    for (let i = 0; i < perMinute; i += 1) {
      await gesture(`En magasin ${i}`);
      await engine.sync();
      expect(engine.getState().status).toBe("synced");
    }

    expect(await countPendingMutations(db)).toBe(0);
    expect(statuses.push.length).toBeGreaterThan(perMinute);
    expect(new Set([...statuses.push, ...statuses.pull])).toEqual(
      new Set([200]),
    );
  }, 60_000);
});
