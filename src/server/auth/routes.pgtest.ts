/**
 * Sign-in, from the request to Postgres: the email, the code and the link,
 * the session they open, the pace of requests, signing out. Emails are kept
 * in memory: nothing leaves.
 */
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

import type { TestDatabase } from "@/db/testing";
import { SYNC_SCHEMA_VERSION } from "@/lib/sync/protocol";
import { createSyncRoutes, type SyncRoutes } from "@/server/sync/http";
import { openSyncDatabase } from "@/server/sync/testing";

import { memberId, type AuthConfig } from "./config";
import { MailError, type MailMessage, type SendMail } from "./mail";
import { DEFAULT_LIMITS, createAuthRoutes, type AuthRoutes } from "./routes";
import { requireSession } from "./session";
import { hashCode, hashToken } from "./tokens";

const ORIGIN = "http://localhost:3000";
const CAMILLE = "camille@example.test";
const INTRUDER = "intrus@example.test";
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
/** The emails leaving after the answer (`after` in a route handler). */
let deferred: Promise<void>[];

const connect = async () => ({ client: database.client, release: () => {} });

beforeAll(async () => {
  database = await openSyncDatabase();
  auth = createAuthRoutes({
    connect,
    readConfig: () => config,
    send: () => send,
    now: () => clock,
    defer: (task) => {
      deferred.push(task());
    },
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

afterEach(() => {
  vi.restoreAllMocks();
});

beforeEach(async () => {
  await database.client.query(
    "truncate auth_requests, auth_challenges, auth_sessions",
  );
  clock = new Date("2026-12-20T10:00:00.000Z");
  outbox = [];
  deferred = [];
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

/** Asks for an email; waits for what leaves after the answer. */
async function askFor(email: string, headers: Record<string, string> = {}) {
  const response = await auth.request(
    post("/api/auth/request", { email }, headers),
  );
  await Promise.all(deferred.splice(0));
  return response;
}

async function ask(email: string, headers: Record<string, string> = {}) {
  const response = await askFor(email, headers);
  return { status: response.status, body: await response.json() };
}

/**
 * What an answer shows, without the values drawn for each request: its
 * status, its headers, the keys of its body and their values but for the
 * identifier of the challenge.
 */
async function shapeOf(response: Response) {
  const body = await response.json();
  return {
    status: response.status,
    headers: [...response.headers.entries()],
    body: { ...body, challengeId: typeof body.challengeId },
  };
}

const codeOf = (message: MailMessage) => /^(\d{6}) /.exec(message.subject)![1]!;
const tokenOf = (message: MailMessage) =>
  /#jeton=([\w-]{43})/.exec(message.text)![1]!;

async function verify(body: unknown) {
  const response = await auth.verify(post("/api/auth/verify", body));
  return {
    status: response.status,
    headers: [...response.headers.entries()],
    body: await response.json(),
    cookie: response.headers.get("set-cookie"),
  };
}

async function sessionCount(): Promise<number> {
  const { rows } = await database.client.query("select 1 from auth_sessions");
  return rows.length;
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

describe("an address without account (ticket #114)", () => {
  it("gets the answer of an address with an account, and no email", async () => {
    const error = vi.spyOn(console, "error");
    const withAccount = await shapeOf(await askFor(CAMILLE));
    const without = await shapeOf(await askFor(INTRUDER));

    expect(without).toEqual(withAccount);
    expect(without).toEqual({
      status: 200,
      headers: expect.any(Array),
      body: {
        challengeId: "string",
        expiresAt: new Date(clock.getTime() + 10 * MINUTE).toISOString(),
        resendAfter: 60,
      },
    });
    expect(outbox.map((message) => message.to)).toEqual([CAMILLE]);
    // A challenge all the same, with no member and nothing of the address.
    const { rows } = await database.client.query<{ member_id: string | null }>(
      "select member_id from auth_challenges order by created_at, member_id",
    );
    expect(rows.map((row) => row.member_id).sort()).toEqual([
      memberId("1"),
      null,
    ]);
    expect(await storedText()).not.toContain("intrus");
    // Nothing written in the logs either.
    expect(error).not.toHaveBeenCalled();
  });

  it("has its code refused as a wrong one, try after try, then as expired", async () => {
    const real = await ask(CAMILLE);
    const right = codeOf(outbox[0]!);
    const wrong = right === "000000" ? "111111" : "000000";
    const decoy = await ask(INTRUDER);

    for (const attemptsLeft of [2, 1, 0]) {
      const withAccount = await verify({
        challengeId: real.body.challengeId,
        code: wrong,
      });
      const without = await verify({
        challengeId: decoy.body.challengeId,
        code: wrong,
      });
      expect(without).toEqual(withAccount);
      expect(without).toMatchObject({
        status: 400,
        body: { error: "invalid_code", attemptsLeft },
        cookie: null,
      });
    }
    const closed = await verify({
      challengeId: decoy.body.challengeId,
      code: wrong,
    });
    expect(closed).toEqual(
      await verify({ challengeId: real.body.challengeId, code: right }),
    );
    expect(closed).toMatchObject({ status: 410, body: { error: "expired" } });
    expect(await sessionCount()).toBe(0);
  });

  it("has its code expire after ten minutes, as any other", async () => {
    const real = await ask(CAMILLE);
    const decoy = await ask(INTRUDER);
    later(10 * MINUTE + 1);

    const without = await verify({
      challengeId: decoy.body.challengeId,
      code: "123456",
    });
    expect(without).toEqual(
      await verify({ challengeId: real.body.challengeId, code: "123456" }),
    );
    expect(without).toMatchObject({ status: 410 });
  });

  it("never opens a session, even with the code or the link of its challenge", async () => {
    const decoy = await ask(INTRUDER);
    // As if its code and its link were known: they are drawn and never
    // sent, so this cannot happen, but a challenge without member must
    // still only lead to « expired ».
    const code = "246802";
    const token = "t".repeat(43);
    await database.client.query(
      `update auth_challenges set code_hash = $2, link_hash = $3 where id = $1`,
      [
        decoy.body.challengeId,
        hashCode(config.secret, decoy.body.challengeId, code),
        hashToken(token),
      ],
    );

    expect(
      await verify({ challengeId: decoy.body.challengeId, code }),
    ).toMatchObject({ status: 410, body: { error: "expired" }, cookie: null });
    later(61_000);
    const again = await ask(INTRUDER);
    const link = "u".repeat(43);
    const forced = await database.client.query(
      `update auth_challenges set link_hash = $2 where id = $1`,
      [again.body.challengeId, hashToken(link)],
    );
    expect(forced.rowCount).toBe(1);
    expect(await verify({ token: link })).toMatchObject({
      status: 410,
      cookie: null,
    });
    // The link was found, and used: not merely unknown.
    const { rows } = await database.client.query(
      "select consumed_at from auth_challenges where id = $1",
      [again.body.challengeId],
    );
    expect(rows[0].consumed_at).not.toBeNull();
    expect(await sessionCount()).toBe(0);
  });

  it("is refused before anything else when not even an address", async () => {
    expect(await ask("camille")).toEqual({
      status: 400,
      body: { error: "invalid_email" },
    });
  });
});

describe("pace of the requests", () => {
  it("is the same with an account or without: one a minute, the same answer", async () => {
    const refusals = [];
    for (const email of [CAMILLE, INTRUDER]) {
      await ask(email);
      refusals.push(await shapeOf(await askFor(email)));
    }
    expect(refusals[1]).toEqual(refusals[0]);
    expect(refusals[1]).toMatchObject({
      status: 429,
      body: { error: "too_many_requests", retryAfter: 60 },
      headers: expect.arrayContaining([["retry-after", "60"]]),
    });
    expect(outbox).toHaveLength(1);

    later(61_000);
    const again = await shapeOf(await askFor(CAMILLE));
    expect(await shapeOf(await askFor(INTRUDER))).toEqual(again);
    expect(again.status).toBe(200);
    expect(outbox).toHaveLength(2);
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
      expect(status).toBe(200);
    }
    expect((await ask(CAMILLE, { "x-real-ip": "198.51.100.200" })).status).toBe(
      429,
    );
  });

  it("allows twenty requests an hour from an origin, whatever the addresses", async () => {
    for (let i = 0; i < 20; i += 1) {
      expect((await ask(`essai${i}@example.test`)).status).toBe(200);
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

  it("a code whose member left the environment since the email, as expired", async () => {
    const { body } = await ask(CAMILLE);
    config = { ...config, members: config.members.slice(1) };

    expect(
      await verify({ challengeId: body.challengeId, code: codeOf(outbox[0]!) }),
    ).toMatchObject({ status: 410, body: { error: "expired" }, cookie: null });
    expect(await sessionCount()).toBe(0);
  });
});

describe("an email that cannot leave", () => {
  it("does not hold the answer: the email leaves after it", async () => {
    // A send that never ends: the answer comes all the same, so its time
    // says nothing of an email (ticket #114).
    send = () => new Promise<void>(() => {});
    const response = await auth.request(
      post("/api/auth/request", { email: CAMILLE }),
    );
    expect(response.status).toBe(200);
    expect(deferred).toHaveLength(1);
    deferred = [];
  });

  it("is not told to the page, which gets the usual answer; the log names the failure only", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    send = async () => {
      throw new MailError("Resend answered 500");
    };
    const failed = await shapeOf(await askFor(CAMILLE));
    const without = await shapeOf(await askFor(INTRUDER));
    send = async () => {
      throw new TypeError("fetch failed");
    };
    later(61_000);
    await askFor(CAMILLE);
    send = async (message) => {
      outbox.push(message);
    };
    later(61_000);

    expect(failed).toEqual(without);
    expect(failed).toMatchObject({ status: 200 });
    expect(error.mock.calls).toEqual([
      ["Sign-in: The sign-in email could not be sent: Resend answered 500"],
      ["Sign-in: the email could not be sent (TypeError)"],
    ]);
    // « Renvoyer » makes up for it: the next request sends.
    expect((await ask(CAMILLE)).status).toBe(200);
    expect(outbox).toHaveLength(1);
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
