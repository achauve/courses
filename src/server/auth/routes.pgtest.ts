/**
 * Sign-in, from the request to Postgres: the email, the code and the link,
 * the session they open, the pace of requests, signing out. Emails are kept
 * in memory: nothing leaves.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { TestDatabase } from "@/db/testing";
import { SYNC_SCHEMA_VERSION } from "@/lib/sync/protocol";
import { createSyncRoutes, type SyncRoutes } from "@/server/sync/http";
import { openSyncDatabase } from "@/server/sync/testing";

import { memberId, type AuthConfig } from "./config";
import type { MailMessage, SendMail } from "./mail";
import { DEFAULT_LIMITS, createAuthRoutes, type AuthRoutes } from "./routes";
import { requireSession } from "./session";

const ORIGIN = "http://localhost:3000";
const CAMILLE = "camille@example.test";
const MINUTE = 60_000;
const DAY = 86_400_000;

let database: TestDatabase;
let auth: AuthRoutes;
let sync: SyncRoutes;
let clock: Date;
let outbox: MailMessage[];
let send: SendMail;
let config: AuthConfig;
let ip: number;

const connect = async () => ({ client: database.client, release: () => {} });

beforeAll(async () => {
  database = await openSyncDatabase();
  auth = createAuthRoutes({
    connect,
    readConfig: () => config,
    send: () => send,
    now: () => clock,
  });
  sync = createSyncRoutes(connect, (request) =>
    requireSession(request, {
      db: database.client,
      now: clock,
      members: config.members,
    }),
  );
});

afterAll(async () => {
  await database.close();
});

beforeEach(async () => {
  await database.client.query(
    "truncate auth_requests, auth_challenges, auth_sessions",
  );
  clock = new Date("2026-12-20T10:00:00.000Z");
  outbox = [];
  send = async (message) => {
    outbox.push(message);
  };
  config = {
    members: [
      { id: memberId("1"), email: CAMILLE, displayName: "Camille" },
      { id: memberId("2"), email: "alex@example.test", displayName: "Alex" },
    ],
    secret: "test-secret-".padEnd(40, "x"),
    appUrl: "https://courses.example",
    transport: { kind: "capture", outbox: "unused" },
  };
  // Each test comes from its own network address.
  ip = (ip ?? 0) + 1;
});

const later = (ms: number) => {
  clock = new Date(clock.getTime() + ms);
};

function post(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Request {
  return new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      host: "localhost:3000",
      origin: ORIGIN,
      "x-real-ip": `198.51.100.${ip}`,
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

async function ask(email: string, headers: Record<string, string> = {}) {
  const response = await auth.request(
    post("/api/auth/request", { email }, headers),
  );
  return { status: response.status, body: await response.json() };
}

const codeOf = (message: MailMessage) => /^(\d{6}) /.exec(message.subject)![1]!;
const tokenOf = (message: MailMessage) =>
  /#jeton=([\w-]{43})/.exec(message.text)![1]!;

async function verify(body: unknown) {
  const response = await auth.verify(post("/api/auth/verify", body));
  return {
    status: response.status,
    body: await response.json(),
    cookie: response.headers.get("set-cookie"),
  };
}

/** Signs Camille in; gives the cookie to send back. */
async function signIn(): Promise<string> {
  const { body } = await ask(CAMILLE);
  const signedIn = await verify({
    challengeId: body.challengeId,
    code: codeOf(outbox.at(-1)!),
  });
  expect(signedIn.status).toBe(200);
  return signedIn.cookie!.split(";")[0]!;
}

async function pull(cookie?: string) {
  return sync.pull(
    post(
      "/api/sync/pull",
      { schemaVersion: SYNC_SCHEMA_VERSION, cursor: 0 },
      cookie ? { cookie } : {},
    ),
  );
}

async function storedText(): Promise<string> {
  const rows = [];
  for (const table of ["auth_challenges", "auth_sessions", "auth_requests"]) {
    rows.push((await database.client.query(`select * from ${table}`)).rows);
  }
  return JSON.stringify(rows);
}

describe("signing in with the code", () => {
  it("sends the email to an allowed address; its code opens a session that syncs", async () => {
    const requested = await ask("  Camille@EXAMPLE.test ");

    expect(requested.status).toBe(200);
    expect(requested.body).toEqual({
      challengeId: expect.any(String),
      expiresAt: new Date(clock.getTime() + 10 * MINUTE).toISOString(),
      resendAfter: 60,
    });
    expect(outbox).toHaveLength(1);
    expect(outbox[0]!.to).toBe(CAMILLE);
    const code = codeOf(outbox[0]!);
    const token = tokenOf(outbox[0]!);
    expect(outbox[0]!.text).toContain(
      `https://courses.example/connexion#jeton=${token}`,
    );

    const signedIn = await verify({
      challengeId: requested.body.challengeId,
      code,
    });
    expect(signedIn.status).toBe(200);
    expect(signedIn.body).toEqual({ email: CAMILLE, displayName: "Camille" });
    expect(signedIn.cookie).toMatch(
      /^courses_session=[\w-]{43}; Path=\/; Max-Age=7776000; HttpOnly; SameSite=Lax$/,
    );
    const cookie = signedIn.cookie!.split(";")[0]!;

    // Nothing in clear: no code, no token, no address, no network address.
    const stored = await storedText();
    for (const secret of [
      code,
      token,
      cookie.split("=")[1]!,
      "camille",
      "198.51.100",
    ]) {
      expect(stored).not.toContain(secret);
    }

    const pulled = await pull(cookie);
    expect(pulled.status).toBe(200);
    expect(pulled.headers.get("set-cookie")).toContain(cookie);
    const { members } = await pulled.json();
    expect(members).toContainEqual({
      id: memberId("1"),
      displayName: "Camille",
    });
  });

  it("allows three tries of a code in all, then closes it", async () => {
    const { body } = await ask(CAMILLE);
    const right = codeOf(outbox[0]!);
    const wrong = right === "000000" ? "111111" : "000000";

    for (const attemptsLeft of [2, 1, 0]) {
      const attempt = await verify({
        challengeId: body.challengeId,
        code: wrong,
      });
      expect(attempt).toMatchObject({
        status: 400,
        body: { error: "invalid_code", attemptsLeft },
        cookie: null,
      });
    }
    expect(
      await verify({ challengeId: body.challengeId, code: right }),
    ).toMatchObject({ status: 410, body: { error: "expired" } });
  });

  it("refuses a code after ten minutes", async () => {
    const { body } = await ask(CAMILLE);
    later(10 * MINUTE + 1);

    expect(
      await verify({ challengeId: body.challengeId, code: codeOf(outbox[0]!) }),
    ).toMatchObject({ status: 410, body: { error: "expired" }, cookie: null });
  });

  it("uses a code once, and the code closes the link of the same email", async () => {
    const { body } = await ask(CAMILLE);
    const code = codeOf(outbox[0]!);

    expect((await verify({ challengeId: body.challengeId, code })).status).toBe(
      200,
    );
    expect(await verify({ challengeId: body.challengeId, code })).toMatchObject(
      {
        status: 410,
      },
    );
    expect(await verify({ token: tokenOf(outbox[0]!) })).toMatchObject({
      status: 410,
    });
  });

  it("keeps the previous code valid when a new email is asked for", async () => {
    // Asking for the address of someone else must not void the code they
    // are typing: the previous emails hold until they expire.
    const first = await ask(CAMILLE);
    later(61_000);
    await ask(CAMILLE);

    expect(
      await verify({
        challengeId: first.body.challengeId,
        code: codeOf(outbox[0]!),
      }),
    ).toMatchObject({ status: 200 });
    expect(await verify({ token: tokenOf(outbox[1]!) })).toMatchObject({
      status: 200,
    });
  });

  it("opens one session only when the same code arrives twice at once", async () => {
    const { body } = await ask(CAMILLE);
    const code = codeOf(outbox[0]!);

    const results = await Promise.all([
      verify({ challengeId: body.challengeId, code }),
      verify({ challengeId: body.challengeId, code }),
    ]);

    expect(results.map((result) => result.status).sort()).toEqual([200, 410]);
    const { rows } = await database.client.query("select 1 from auth_sessions");
    expect(rows).toHaveLength(1);
  });
});

describe("signing in with the link", () => {
  it("opens a session once, and closes the code of the same email", async () => {
    const { body } = await ask(CAMILLE);
    const token = tokenOf(outbox[0]!);

    const signedIn = await verify({ token });
    expect(signedIn).toMatchObject({
      status: 200,
      body: { email: CAMILLE, displayName: "Camille" },
    });
    expect((await pull(signedIn.cookie!.split(";")[0])).status).toBe(200);
    expect(await verify({ token })).toMatchObject({ status: 410 });
    expect(
      await verify({ challengeId: body.challengeId, code: codeOf(outbox[0]!) }),
    ).toMatchObject({ status: 410 });
  });

  it("refuses a forged or expired link", async () => {
    await ask(CAMILLE);
    expect(await verify({ token: "x".repeat(43) })).toMatchObject({
      status: 410,
    });
    later(11 * MINUTE);
    expect(await verify({ token: tokenOf(outbox[0]!) })).toMatchObject({
      status: 410,
    });
  });
});

describe("an address that is not allowed", () => {
  it("is told so; nothing is created and nothing is sent", async () => {
    expect(await ask("intrus@example.test")).toEqual({
      status: 403,
      body: { error: "not_allowed" },
    });
    expect(outbox).toEqual([]);
    const { rows } = await database.client.query(
      "select 1 from auth_challenges",
    );
    expect(rows).toEqual([]);
  });

  it("is refused before anything else when not even an address", async () => {
    expect(await ask("camille")).toEqual({
      status: 400,
      body: { error: "invalid_email" },
    });
  });
});

describe("pace of the requests", () => {
  it("is the same for an allowed address and a refused one: one a minute", async () => {
    for (const email of [CAMILLE, "intrus@example.test"]) {
      await ask(email);
      const again = await ask(email);
      expect(again).toEqual({
        status: 429,
        body: { error: "too_many_requests", retryAfter: 60 },
      });
    }
    expect(outbox).toHaveLength(1);

    later(61_000);
    expect((await ask(CAMILLE)).status).toBe(200);
    expect((await ask("intrus@example.test")).status).toBe(403);
  });

  it("allows five requests an hour for an address, from any origin", async () => {
    for (let i = 0; i < 5; i += 1) {
      const { status } = await ask(CAMILLE, { "x-real-ip": `203.0.113.${i}` });
      expect(status).toBe(200);
      later(61_000);
    }
    const sixth = await ask(CAMILLE, { "x-real-ip": "203.0.113.99" });
    expect(sixth.status).toBe(429);
    expect(sixth.body.retryAfter).toBe(3600 - 5 * 61);
    expect(outbox).toHaveLength(5);
  });

  it("allows ten requests a day for an address, which bounds the codes that can be guessed", async () => {
    for (let i = 0; i < 10; i += 1) {
      expect(
        (await ask(CAMILLE, { "x-real-ip": `203.0.113.${i}` })).status,
      ).toBe(200);
      later(i % 5 === 4 ? 60 * MINUTE : 61_000);
    }
    const eleventh = await ask(CAMILLE, { "x-real-ip": "203.0.113.99" });
    expect(eleventh.status).toBe(429);
    expect(outbox).toHaveLength(10);
  });

  it("counts by the address the platform gives, not by the one the client claims", async () => {
    for (let i = 0; i < 20; i += 1) {
      const { status } = await ask(`essai${i}@example.test`, {
        "x-real-ip": "198.51.100.200",
        "x-forwarded-for": `192.0.2.${i}`,
      });
      expect(status).toBe(403);
    }
    expect((await ask(CAMILLE, { "x-real-ip": "198.51.100.200" })).status).toBe(
      429,
    );
  });

  it("allows twenty requests an hour from an origin, whatever the addresses", async () => {
    for (let i = 0; i < 20; i += 1) {
      expect((await ask(`essai${i}@example.test`)).status).toBe(403);
    }
    expect((await ask(CAMILLE)).status).toBe(429);
    expect(outbox).toEqual([]);
    later(60 * MINUTE);
    expect((await ask(CAMILLE)).status).toBe(200);
  });
});

describe("the session", () => {
  it("lasts 90 days from the last sync", async () => {
    const cookie = await signIn();

    later(80 * DAY);
    expect((await pull(cookie)).status).toBe(200);
    later(80 * DAY);
    expect((await pull(cookie)).status).toBe(200);
    later(90 * DAY + MINUTE);
    expect((await pull(cookie)).status).toBe(401);
  });

  it("ends on sign out, on the server too", async () => {
    const cookie = await signIn();

    const signedOut = await auth.signOut(
      post("/api/auth/logout", {}, { cookie }),
    );
    expect(signedOut.status).toBe(200);
    expect(signedOut.headers.get("set-cookie")).toMatch(
      /^courses_session=; Path=\/; Max-Age=0; HttpOnly; SameSite=Lax$/,
    );
    // The browser could keep the cookie: the server no longer takes it.
    expect((await pull(cookie)).status).toBe(401);
  });

  it("ends when its address leaves the environment", async () => {
    const cookie = await signIn();
    config = { ...config, members: config.members.slice(1) };

    expect((await pull(cookie)).status).toBe(401);
  });

  it("is refused without a cookie, or with a forged one", async () => {
    await signIn();
    expect((await pull()).status).toBe(401);
    expect((await pull(`courses_session=${"a".repeat(43)}`)).status).toBe(401);
  });
});

describe("what a route refuses", () => {
  it("a request made by another site", async () => {
    for (const route of [auth.request, auth.verify, auth.signOut]) {
      const response = await route(
        post(
          "/api/auth/request",
          { email: CAMILLE },
          { origin: "https://evil.example" },
        ),
      );
      expect(response.status).toBe(403);
    }
    expect(outbox).toEqual([]);
  });

  it("an email that cannot leave: its code is not kept", async () => {
    send = async () => {
      throw new Error("Resend answered 500");
    };

    expect(await ask(CAMILLE)).toEqual({
      status: 503,
      body: { error: "unavailable" },
    });
    const { rows } = await database.client.query(
      "select 1 from auth_challenges",
    );
    expect(rows).toEqual([]);
  });
});

it("keeps the default pace", () => {
  expect(DEFAULT_LIMITS).toEqual({
    resendDelaySeconds: 60,
    perAddressPerHour: 5,
    perAddressPerDay: 10,
    perOriginPerHour: 20,
  });
});
