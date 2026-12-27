// @vitest-environment node
/**
 * The line of log of the three sign-in routes (ticket #200): the category of
 * the result, and never an address, a code or a token. The database is
 * replaced by the store of the tests.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLogSink } from "@/server/observability/api-log";

import { memberId, type AuthConfig } from "./config";
import { SESSION_COOKIE } from "./cookies";
import type { MailMessage } from "./mail";
import { createAuthRoutes, type AuthRoutes } from "./routes";
import * as store from "./store";
import { hashCode } from "./tokens";

vi.mock("./store");
vi.mock("@/server/sync/pull", () => ({ recordMember: vi.fn(async () => {}) }));

const SECRET = "test-secret-".padEnd(40, "x");
const CAMILLE = "camille@example.test";
const INTRUDER = "intrus@example.test";
const CODE = "482913";
const CHALLENGE = "44444444-4444-4444-8444-444444444444";
const TOKEN = "t".repeat(43);

const config: AuthConfig = {
  members: [
    { id: memberId(CAMILLE, SECRET), email: CAMILLE, displayName: "Camille" },
  ],
  admin: null,
  secret: SECRET,
  appUrl: "https://courses.example.test",
  transport: { kind: "capture", outbox: "unused" },
};

const lines: Record<string, unknown>[] = [];
let sent: MailMessage[];
let routes: AuthRoutes;

beforeEach(() => {
  sent = [];
  vi.mocked(store.forgetOldRecords).mockResolvedValue();
  vi.mocked(store.takeRequestTurn).mockResolvedValue(0);
  vi.mocked(store.createChallenge).mockResolvedValue();
  vi.mocked(store.createSession).mockResolvedValue();
  vi.mocked(store.revokeSession).mockResolvedValue();
  setLogSink((_level, line) => {
    lines.push(JSON.parse(line));
  });
  routes = createAuthRoutes({
    connect: async () => ({
      client: { query: async () => ({ rows: [] }) } as never,
      release: () => {},
    }),
    readConfig: () => config,
    send: () => async (message) => {
      sent.push(message);
    },
    now: () => new Date("2026-12-20T10:00:00.000Z"),
    defer: (task) => void task(),
  });
});

afterEach(() => {
  setLogSink();
  lines.length = 0;
  vi.resetAllMocks();
});

function post(path: string, body: unknown, cookie?: string): Request {
  return new Request(`http://localhost:3000${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      host: "localhost:3000",
      origin: "http://localhost:3000",
      "x-real-ip": "198.51.100.7",
      ...(cookie === undefined ? {} : { cookie }),
    },
    body: JSON.stringify(body),
  });
}

/** Nothing of what a person types or receives may be in a line. */
function expectNoSecret() {
  const text = JSON.stringify(lines);
  for (const forbidden of [
    CAMILLE,
    INTRUDER,
    "example.test",
    CODE,
    TOKEN,
    SECRET,
  ]) {
    expect(text).not.toContain(forbidden);
  }
}

describe("the line of auth/request", () => {
  it("says a code was sent, without the address, and gives no name", async () => {
    const answer = await routes.request(
      post("/api/auth/request", { email: CAMILLE }),
    );

    expect(answer.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(lines).toEqual([
      {
        level: "info",
        event: "api",
        route: "auth/request",
        status: 200,
        ms: expect.any(Number),
        result: "sent",
      },
    ]);
    expectNoSecret();
  });

  it("says no code was sent to an address without account, and answers it the same", async () => {
    const known = await routes.request(
      post("/api/auth/request", { email: CAMILLE }),
    );
    lines.length = 0;

    const unknown = await routes.request(
      post("/api/auth/request", { email: INTRUDER }),
    );

    expect(unknown.status).toBe(known.status);
    expect(Object.keys(await unknown.json()).sort()).toEqual(
      Object.keys(await known.json()).sort(),
    );
    expect(sent).toHaveLength(1);
    expect(lines[0]).toMatchObject({ status: 200, result: "not_sent" });
    expectNoSecret();
  });

  it("says too many tries", async () => {
    vi.mocked(store.takeRequestTurn).mockResolvedValue(30);

    const answer = await routes.request(
      post("/api/auth/request", { email: CAMILLE }),
    );

    expect(answer.status).toBe(429);
    expect(lines[0]).toMatchObject({
      level: "warn",
      status: 429,
      result: "throttled",
    });
    expectNoSecret();
  });

  it("says a request that is not one", async () => {
    await routes.request(
      post("/api/auth/request", { email: "not an address" }),
    );
    await routes.request(post("/api/auth/request", { nothing: true }));

    expect(lines.map((line) => [line.status, line.result])).toEqual([
      [400, "invalid"],
      [400, "invalid"],
    ]);
  });

  it("writes the failure of the database by its place, never its message", async () => {
    vi.mocked(store.forgetOldRecords).mockRejectedValue(
      Object.assign(new Error(`could not insert ${CAMILLE}`), {
        code: "XX000",
      }),
    );

    const answer = await routes.request(
      post("/api/auth/request", { email: CAMILLE }),
    );

    expect(answer.status).toBe(503);
    expect(lines[0]).toMatchObject({
      level: "error",
      status: 503,
      msg: "Sign-in: the request failed",
      code: "XX000",
    });
    expectNoSecret();
  });
});

describe("the line of auth/verify", () => {
  const attempt = (attemptsLeft: number) => ({
    memberId: config.members[0]!.id,
    codeHash: hashCode(SECRET, CHALLENGE, CODE),
    attemptsLeft,
  });

  it("names the person once the code is accepted, and gives the device the cookie will have", async () => {
    vi.mocked(store.spendCodeAttempt).mockResolvedValue(attempt(4));
    vi.mocked(store.consumeChallenge).mockResolvedValue(config.members[0]!.id);

    const answer = await routes.verify(
      post("/api/auth/verify", { challengeId: CHALLENGE, code: CODE }),
    );

    expect(answer.status).toBe(200);
    expect(lines).toEqual([
      {
        level: "info",
        event: "api",
        route: "auth/verify",
        status: 200,
        ms: expect.any(Number),
        member: "Camille",
        device: expect.stringMatching(/^[0-9a-f]{8}$/),
        result: "accepted",
      },
    ]);
    // The same identifier as the one of the sync calls that carry the cookie.
    const cookie = answer.headers.get("set-cookie")!.split(";")[0]!;
    const device = lines[0]!.device;
    lines.length = 0;
    await routes.signOut(post("/api/auth/logout", {}, cookie));
    expect(lines[0]!.device).toBe(device);
    expectNoSecret();
  });

  it("says a wrong code, and then the last one", async () => {
    vi.mocked(store.spendCodeAttempt)
      .mockResolvedValueOnce(attempt(3))
      .mockResolvedValueOnce(attempt(0));

    for (let time = 0; time < 2; time += 1) {
      const answer = await routes.verify(
        post("/api/auth/verify", { challengeId: CHALLENGE, code: "000000" }),
      );
      expect(answer.status).toBe(400);
    }

    expect(lines.map((line) => line.result)).toEqual([
      "refused",
      "too_many_attempts",
    ]);
    expect(lines[0]).not.toHaveProperty("member");
    expectNoSecret();
  });

  it("says a code that is no longer worth anything, and a request that is not one", async () => {
    vi.mocked(store.spendCodeAttempt).mockResolvedValue(null);

    await routes.verify(
      post("/api/auth/verify", { challengeId: CHALLENGE, code: CODE }),
    );
    await routes.verify(post("/api/auth/verify", { code: 12 }));

    expect(lines.map((line) => [line.status, line.result])).toEqual([
      [410, "expired"],
      [400, "invalid"],
    ]);
    expect(lines[0]).not.toHaveProperty("member");
    expectNoSecret();
  });

  it("says a link used with a token that holds no more", async () => {
    vi.mocked(store.consumeChallenge).mockResolvedValue(null);

    const answer = await routes.verify(
      post("/api/auth/verify", { token: TOKEN }),
    );

    expect(answer.status).toBe(410);
    expect(lines[0]).toMatchObject({ result: "expired" });
    expectNoSecret();
  });
});

describe("the line of auth/logout", () => {
  it("gives the device of the cookie, and no name: the session is not checked", async () => {
    const answer = await routes.signOut(
      post("/api/auth/logout", {}, `${SESSION_COOKIE}=${TOKEN}`),
    );

    expect(answer.status).toBe(200);
    expect(lines).toEqual([
      {
        level: "info",
        event: "api",
        route: "auth/logout",
        status: 200,
        ms: expect.any(Number),
        device: expect.stringMatching(/^[0-9a-f]{8}$/),
      },
    ]);
    expectNoSecret();
  });

  it("is a line with no device when there is no cookie", async () => {
    await routes.signOut(post("/api/auth/logout", {}));

    expect(lines[0]).not.toHaveProperty("device");
    expect(lines[0]).toMatchObject({ route: "auth/logout", status: 200 });
  });
});
