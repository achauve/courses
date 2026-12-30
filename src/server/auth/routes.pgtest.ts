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

import {
  openRuntimeDatabase,
  type RuntimeDatabase,
  type TestDatabase,
} from "@/db/testing";
import { devicesSchema } from "@/lib/auth/protocol";
import { deterministicId, newId } from "@/lib/model/ids";
import { SYNC_SCHEMA_VERSION, type PushedMutation } from "@/lib/sync/protocol";
import { createSyncRoutes, type SyncRoutes } from "@/server/sync/http";
import { fields, openSyncDatabase } from "@/server/sync/testing";

import { memberId, readAuthConfig, type AuthConfig } from "./config";
import { createDeviceRoutes, type DeviceRoutes } from "./devices";
import { MailError, type MailMessage, type SendMail } from "./mail";
import { DEFAULT_LIMITS, createAuthRoutes, type AuthRoutes } from "./routes";
import { requireSession } from "./session";
import { hashCode, hashToken, newToken } from "./tokens";

const ORIGIN = "http://localhost:3000";
const CAMILLE = "camille@example.test";
const ALEX = "alex@example.test";
const SECRET = "test-secret-".padEnd(40, "x");
/** The account of an address. */
const idOf = (email: string) => memberId(email, SECRET);
const INTRUDER = "intrus@example.test";
const MINUTE = 60_000;
const DAY = 86_400_000;

let database: TestDatabase;
/**
 * The routes and the guard work through this connection, as the application
 * does in production: a database user that only reads and writes the data
 * (ticket #252). The tests read and prepare the data through `database`.
 */
let runtime: RuntimeDatabase;
let auth: AuthRoutes;
let sync: SyncRoutes;
let devices: DeviceRoutes;
let clock: Date;
let outbox: MailMessage[];
let send: SendMail;
let config: AuthConfig;
/** How the routes read the configuration: `config`, unless a test says. */
let readConfig: () => AuthConfig;
let ip: number;
/** The emails leaving after the answer (`after` in a route handler). */
let deferred: Promise<void>[];

const connect = async () => ({ client: runtime.client, release: () => {} });

beforeAll(async () => {
  database = await openSyncDatabase();
  runtime = await openRuntimeDatabase(database);
  auth = createAuthRoutes({
    connect,
    readConfig: () => readConfig(),
    send: () => send,
    now: () => clock,
    defer: (task) => {
      deferred.push(task());
    },
  });
  const guard = (request: Request) =>
    requireSession(request, {
      db: runtime.client,
      now: clock,
      members: config.members,
    });
  sync = createSyncRoutes(connect, guard);
  devices = createDeviceRoutes({
    db: () => runtime.client,
    guard,
    now: () => clock,
  });
});

afterAll(async () => {
  await runtime.close();
  await database.close();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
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
      { id: idOf(CAMILLE), email: CAMILLE, displayName: "Camille" },
      { id: idOf(ALEX), email: ALEX, displayName: "Alex" },
    ],
    admin: null,
    secret: SECRET,
    appUrl: "https://courses.example",
    transport: { kind: "capture", outbox: "unused" },
  };
  readConfig = () => config;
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

const codeOf = (message: MailMessage) => / : (\d{6})$/m.exec(message.text)![1]!;
const tokenOf = (message: MailMessage) =>
  /#jeton=([\w-]{43})/.exec(message.text)![1]!;

async function verify(body: unknown, headers: Record<string, string> = {}) {
  const response = await auth.verify(post("/api/auth/verify", body, headers));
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
async function signIn(headers: Record<string, string> = {}): Promise<string> {
  const { body } = await ask(CAMILLE);
  const signedIn = await verify(
    { challengeId: body.challengeId, code: codeOf(outbox.at(-1)!) },
    headers,
  );
  expect(signedIn.status).toBe(200);
  return signedIn.cookie!.split(";")[0]!;
}

async function pull(cookie?: string, headers: Record<string, string> = {}) {
  return sync.pull(
    post(
      "/api/sync/pull",
      { schemaVersion: SYNC_SCHEMA_VERSION, cursor: 0 },
      { ...headers, ...(cookie ? { cookie } : {}) },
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
      id: idOf(CAMILLE),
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
      idOf(CAMILLE),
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

describe("an entry out of bounds (ticket #223)", () => {
  const LONG = 300_000;
  const invalid = { status: 400, body: { error: "invalid_request" } };

  it("is refused as an invalid request when the body is too large, whatever it holds, and leaves nothing", async () => {
    const start = performance.now();
    for (const email of [CAMILLE, INTRUDER, `a@${".".repeat(LONG)}`]) {
      const response = await auth.request(
        post("/api/auth/request", { email, more: "x".repeat(LONG) }),
      );
      expect({
        status: response.status,
        body: await response.json(),
      }).toEqual(invalid);
    }
    for (const body of [
      { token: "t".repeat(LONG) },
      { challengeId: newId(), code: "1".repeat(LONG) },
      { challengeId: "4".repeat(LONG), code: "123456" },
    ]) {
      expect(await verify(body)).toMatchObject({ ...invalid, cookie: null });
    }
    expect(performance.now() - start).toBeLessThan(500);

    expect(outbox).toEqual([]);
    expect(await storedText()).toBe("[[],[],[]]");
  });

  it("is refused as an invalid address when only the address is too long", async () => {
    expect(await ask(`${"a".repeat(1000)}@example.test`)).toEqual({
      status: 400,
      body: { error: "invalid_email" },
    });
  });

  it("does not hold back the longest address, each character escaped", async () => {
    const address = `${"a".repeat(241)}@example.test`;
    const escaped = [...address]
      .map((one) => `\\u${one.charCodeAt(0).toString(16).padStart(4, "0")}`)
      .join("");
    const request = post("/api/auth/request", {});
    const response = await auth.request(
      new Request(request.url, {
        method: "POST",
        headers: request.headers,
        body: `{"email":"${escaped}"}`,
      }),
    );
    expect(response.status).toBe(200);
  });

  it("does not matter when signing out: the body is not read", async () => {
    const request = post(
      "/api/auth/logout",
      { more: "x".repeat(LONG) },
      { cookie: await signIn() },
    );

    expect((await auth.signOut(request)).status).toBe(200);
    expect(request.bodyUsed).toBe(false);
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

  it("allows five requests an hour for an address from an origin", async () => {
    for (let i = 0; i < 5; i += 1) {
      expect((await ask(CAMILLE)).status).toBe(200);
      later(61_000);
    }
    const sixth = await ask(CAMILLE);
    expect(sixth.status).toBe(429);
    expect(sixth.body.retryAfter).toBe(3600 - 5 * 61);
    // What someone else asked for does not hold back its owner, elsewhere.
    expect((await ask(CAMILLE, { "x-real-ip": "203.0.113.99" })).status).toBe(
      200,
    );
  });

  it("allows ten requests a day for an address from an origin", async () => {
    for (let i = 0; i < 10; i += 1) {
      expect((await ask(CAMILLE)).status).toBe(200);
      later(i % 5 === 4 ? 60 * MINUTE : 61_000);
    }
    expect((await ask(CAMILLE)).status).toBe(429);
    expect((await ask(CAMILLE, { "x-real-ip": "203.0.113.99" })).status).toBe(
      200,
    );
  });

  // With an account or without: nothing in the answer tells them apart.
  it.each([
    ["ten requests an hour", 10, () => 1000],
    [
      "twenty requests a day",
      20,
      (i: number) => (i % 10 === 9 ? 60 * MINUTE : 1000),
    ],
  ])(
    "allows %s for an address, all origins together, with the same answer for any address",
    async (_name, allowed, pause) => {
      const start = clock;
      const shapes = [];
      for (const email of [CAMILLE, INTRUDER]) {
        clock = start;
        const answers = [];
        for (let i = 0; i <= allowed; i += 1) {
          answers.push(
            await shapeOf(
              await askFor(email, { "x-real-ip": `203.0.113.${i}` }),
            ),
          );
          later(pause(i));
        }
        expect(answers.map(({ status }) => status)).toEqual([
          ...Array<number>(allowed).fill(200),
          429,
        ]);
        shapes.push(answers);
      }
      expect(shapes[1]).toEqual(shapes[0]);
      expect(outbox).toHaveLength(allowed);
    },
  );

  it("counts an IPv6 network as one origin", async () => {
    for (let i = 0; i < 20; i += 1) {
      const { status } = await ask(`essai${i}@example.test`, {
        "x-real-ip": `2001:db8:1:2:${i.toString(16)}::1`,
      });
      expect(status).toBe(200);
    }
    expect(
      (await ask(CAMILLE, { "x-real-ip": "2001:db8:1:2::9" })).status,
    ).toBe(429);
    expect(
      (await ask(CAMILLE, { "x-real-ip": "2001:db8:1:3::9" })).status,
    ).toBe(200);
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

describe("the failures of an origin (ticket #253)", () => {
  /** A wrong code: a letter is never drawn, but six digits may be right. */
  const wrongFor = (message: MailMessage) =>
    codeOf(message) === "000000" ? "000001" : "000000";
  const { failuresPerHour } = DEFAULT_LIMITS;

  /** As many failures as it takes, from the origin of the test. */
  async function fail(times: number) {
    for (let i = 0; i < times; i += 1) {
      const { status } = await verify({ token: newToken() });
      expect(status).toBe(410);
    }
  }

  it("hold back its next tries, a right one too, which spends nothing", async () => {
    const { body } = await ask(CAMILLE);
    const code = codeOf(outbox[0]!);
    await fail(failuresPerHour - 1);
    // A wrong code counts like a link that is not known.
    expect(
      (
        await verify({
          challengeId: body.challengeId,
          code: wrongFor(outbox[0]!),
        })
      ).body,
    ).toEqual({ error: "invalid_code", attemptsLeft: 2 });

    later(MINUTE);
    const held = await verify({ challengeId: body.challengeId, code });
    expect(held).toMatchObject({
      status: 429,
      body: { error: "too_many_requests", retryAfter: 59 * 60 },
      cookie: null,
    });
    expect(held.headers).toContainEqual(["retry-after", String(59 * 60)]);
    expect((await verify({ token: tokenOf(outbox[0]!) })).status).toBe(429);

    // From elsewhere, the same code still has its two tries.
    const elsewhere = { "x-real-ip": "203.0.113.7" };
    expect(
      (
        await verify(
          { challengeId: body.challengeId, code: wrongFor(outbox[0]!) },
          elsewhere,
        )
      ).body,
    ).toEqual({ error: "invalid_code", attemptsLeft: 1 });
    expect(
      (await verify({ challengeId: body.challengeId, code }, elsewhere)).status,
    ).toBe(200);
  });

  it("are forgotten after an hour, and a success is not one", async () => {
    await fail(failuresPerHour);
    expect((await verify({ token: newToken() })).status).toBe(429);
    later(60 * MINUTE);
    await signIn();
    await fail(failuresPerHour);
    expect((await verify({ token: newToken() })).status).toBe(429);
  });

  it("are counted one by one, even all at once on several connections", async () => {
    const connections: RuntimeDatabase[] = [];
    for (let i = 0; i < 4; i += 1) {
      connections.push(await openRuntimeDatabase(database));
    }
    try {
      const each = connections.map(({ client }) =>
        createAuthRoutes({
          connect: async () => ({ client, release: () => {} }),
          readConfig: () => config,
          now: () => clock,
        }),
      );
      // One failure left, four calls at once: again and again, since one time
      // could go well by chance.
      for (let round = 0; round < 10; round += 1) {
        ip += 1;
        await fail(failuresPerHour - 1);
        const answers = await Promise.all(
          each.map((routes) =>
            routes.verify(post("/api/auth/verify", { token: newToken() })),
          ),
        );
        expect(answers.map(({ status }) => status).sort()).toEqual([
          410, 429, 429, 429,
        ]);
      }
    } finally {
      for (const connection of connections) await connection.close();
    }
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

describe("the name of the cookie (ticket #254)", () => {
  const ATTRIBUTES = "Path=/; Max-Age=7776000; HttpOnly; SameSite=Lax; Secure";
  const GONE = "Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure";

  it("keeps open a session opened before the change, and gives it the new name", async () => {
    // Off the hosting platform, the name is still the one of before.
    const before = await signIn();
    const token = before.split("=")[1]!;
    expect(before).toBe(`courses_session=${token}`);
    vi.stubEnv("VERCEL_ENV", "production");

    const first = await pull(before);
    expect(first.status).toBe(200);
    // The one of before stays, for a deployment rolled back to its version.
    expect(first.headers.getSetCookie()).toEqual([
      `__Host-courses_session=${token}; ${ATTRIBUTES}`,
    ]);

    const both = `${before}; __Host-courses_session=${token}`;
    for (const cookie of [both, `__Host-courses_session=${token}`]) {
      const next = await pull(cookie);
      expect(next.status).toBe(200);
      expect(next.headers.getSetCookie()).toEqual([
        `__Host-courses_session=${token}; ${ATTRIBUTES}`,
      ]);
    }
    expect(await sessionCount()).toBe(1);
  });

  it("does not look at the previous name beside the new one", async () => {
    const open = await signIn();
    vi.stubEnv("VERCEL_ENV", "production");

    const response = await pull(
      `${open}; __Host-courses_session=${"a".repeat(43)}`,
    );

    expect(response.status).toBe(401);
  });

  it("leaves no previous name behind a new sign-in, whose session takes the place of the one before", async () => {
    const before = await signIn();
    vi.stubEnv("VERCEL_ENV", "production");
    later(2 * MINUTE);
    const { body } = await ask(CAMILLE);
    const response = await auth.verify(
      post(
        "/api/auth/verify",
        { challengeId: body.challengeId, code: codeOf(outbox.at(-1)!) },
        { cookie: before },
      ),
    );

    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie()).toEqual([
      expect.stringMatching(/^__Host-courses_session=[\w-]{43}; /),
      `courses_session=; ${GONE}`,
    ]);
    expect((await pull(before)).status).toBe(401);
  });

  it("signs out under both names", async () => {
    const before = await signIn();
    vi.stubEnv("VERCEL_ENV", "production");

    const response = await auth.signOut(
      post("/api/auth/logout", {}, { cookie: before }),
    );

    expect(response.headers.getSetCookie()).toEqual([
      `__Host-courses_session=; ${GONE}`,
      `courses_session=; ${GONE}`,
    ]);
    expect((await pull(before)).status).toBe(401);
  });
});

describe("the cookie of a production server off Vercel (ticket #325)", () => {
  /** The same call, as it reaches the server through different paths. */
  const REQUESTS: [string, string, Record<string, string>][] = [
    ["on this machine", "http://localhost:3000", {}],
    ["on the loopback address", "http://127.0.0.1:3000", {}],
    ["on every address", "http://0.0.0.0:3000", {}],
    [
      "behind a proxy",
      "http://127.0.0.1:3000",
      {
        "x-forwarded-host": "courses.example.test",
        "x-forwarded-proto": "https",
      },
    ],
    [
      "behind a proxy that says http",
      "http://127.0.0.1:3000",
      {
        "x-forwarded-host": "courses.example.test",
        "x-forwarded-proto": "http",
      },
    ],
  ];

  /** A sign-in, then a sync, then a sign-out: every cookie they give. */
  async function cookiesOf(url: string, headers: Record<string, string>) {
    const send = (path: string, body: unknown, cookie?: string) =>
      new Request(`${url}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: `https://${headers["x-forwarded-host"] ?? new URL(url).host}`,
          ...headers,
          ...(cookie === undefined ? {} : { cookie }),
        },
        body: JSON.stringify(body),
      });
    const { body } = await ask(CAMILLE);
    const opened = await auth.verify(
      send("/api/auth/verify", {
        challengeId: body.challengeId,
        code: codeOf(outbox.at(-1)!),
      }),
    );
    expect(opened.status).toBe(200);
    const cookie = opened.headers.getSetCookie()[0]!.split(";")[0]!;
    const pulled = await sync.pull(
      send(
        "/api/sync/pull",
        { schemaVersion: SYNC_SCHEMA_VERSION, cursor: 0 },
        cookie,
      ),
    );
    expect(pulled.status).toBe(200);
    const closed = await auth.signOut(send("/api/auth/logout", {}, cookie));
    expect(closed.status).toBe(200);
    return [opened, pulled, closed].flatMap((response) =>
      response.headers.getSetCookie(),
    );
  }

  beforeEach(() => vi.stubEnv("NODE_ENV", "production"));

  it.each(REQUESTS)(
    "is Secure and held to its host, for a request %s",
    async (_name, url, headers) => {
      vi.stubEnv("APP_URL", "https://courses.example.test");

      const cookies = await cookiesOf(url, headers);

      expect(cookies).toHaveLength(5);
      for (const cookie of cookies) expect(cookie).toMatch(/; Secure$/);
      expect(
        cookies.filter((cookie) => cookie.startsWith("__Host-")),
      ).toHaveLength(3);
    },
  );

  it.each(REQUESTS.slice(0, 2))(
    "is neither when APP_URL is an http address of this machine, for a request %s",
    async (_name, url, headers) => {
      vi.stubEnv("APP_URL", "http://localhost:3000");

      const cookies = await cookiesOf(url, headers);

      expect(cookies).toHaveLength(3);
      for (const cookie of cookies) {
        expect(cookie).toMatch(/^courses_session=.*; SameSite=Lax$/);
      }
    },
  );
});

describe("the local mode of a production build (ticket #325)", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_URL", "http://localhost:3000");
  });

  it("serves this machine only: every route refuses the page of another, and locks nothing", async () => {
    const cookie = await signIn();
    const elsewhere = {
      cookie,
      host: "courses.example.test",
      origin: "https://courses.example.test",
    };
    const sent = outbox.length;

    const refusals = [
      await auth.request(post("/api/auth/request", { email: ALEX }, elsewhere)),
      await auth.verify(post("/api/auth/verify", {}, elsewhere)),
      await auth.signOut(post("/api/auth/logout", {}, elsewhere)),
      await devices.list(post("/api/auth/devices", {}, elsewhere)),
      await pull(cookie, elsewhere),
      await sync.push(post("/api/sync/push", {}, elsewhere)),
    ];

    for (const refusal of refusals) {
      expect(refusal.status).toBe(403);
      expect(await refusal.json()).toEqual({ error: "forbidden_origin" });
      expect(refusal.headers.getSetCookie()).toEqual([]);
    }
    expect(outbox).toHaveLength(sent);
    // The session is untouched, and this machine is still answered.
    expect((await pull(cookie)).status).toBe(200);
  });
});

describe("the sessions of a member (ticket #220)", () => {
  const IPHONE =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1";
  const WINDOWS =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

  /** The sessions, the oldest first. */
  async function sessions() {
    const { rows } = await database.client.query<{
      last_seen_at: Date;
      revoked_at: Date | null;
      device_browser: string | null;
      device_system: string | null;
      device_installed: boolean | null;
    }>(
      `select last_seen_at, revoked_at, device_browser, device_system, device_installed
       from auth_sessions order by created_at`,
    );
    return rows;
  }

  it("end six months after the sign-in, however much they are used", async () => {
    clock = new Date("2026-01-10T10:00:00.000Z");
    const cookie = await signIn();

    for (const day of ["2026-03-20", "2026-05-20", "2026-07-10"]) {
      clock = new Date(`${day}T09:59:59.000Z`);
      expect((await pull(cookie)).status).toBe(200);
      // Noted to the end, though the end itself no longer moves.
      expect((await sessions())[0]!.last_seen_at).toEqual(clock);
    }
    clock = new Date("2026-07-10T10:00:00.000Z");
    expect((await pull(cookie)).status).toBe(401);
  });

  it("end after six months even when the row states a later end", async () => {
    clock = new Date("2026-01-10T10:00:00.000Z");
    const cookie = await signIn();
    await database.client.query(
      "update auth_sessions set expires_at = '2027-01-01'",
    );

    clock = new Date("2026-07-10T10:00:00.000Z");
    expect((await pull(cookie)).status).toBe(401);
  });

  it("are replaced when the same browser signs in again, and in this browser only", async () => {
    const other = await signIn();
    later(2 * MINUTE);
    const before = await signIn();
    later(2 * MINUTE);
    const after = await signIn({ cookie: before });

    expect((await pull(before)).status).toBe(401);
    expect((await pull(after)).status).toBe(200);
    expect((await pull(other)).status).toBe(200);
  });

  it("stay as they are when the code typed is wrong", async () => {
    const cookie = await signIn();
    later(2 * MINUTE);
    const { body } = await ask(CAMILLE);
    const right = codeOf(outbox.at(-1)!);

    const refused = await verify(
      {
        challengeId: body.challengeId,
        code: right === "000000" ? "000001" : "000000",
      },
      { cookie },
    );
    expect(refused.status).toBe(400);
    expect((await pull(cookie)).status).toBe(200);
  });

  it("end for good at the next activity of another member once the address is taken out", async () => {
    const camille = await signIn();
    const { body } = await ask(ALEX);
    const alex = (
      await verify({
        challengeId: body.challengeId,
        code: codeOf(outbox.at(-1)!),
      })
    ).cookie!.split(";")[0]!;
    const members = config.members;

    // Alex is taken out, and their device does not come meanwhile.
    config = { ...config, members: members.slice(0, 1) };
    later(59 * MINUTE);
    expect((await pull(camille)).status).toBe(200);
    expect((await sessions()).map((row) => row.revoked_at)).toEqual([
      null,
      null,
    ]);
    // Once an hour at most: with the renewal of the session of Camille.
    later(MINUTE);
    expect((await pull(camille)).status).toBe(200);

    config = { ...config, members };
    expect((await pull(alex)).status).toBe(401);
    expect((await pull(camille)).status).toBe(200);
  });

  it("say what device they are on, in codes: nothing of the text of the browser, nor a network address", async () => {
    await signIn({ "user-agent": IPHONE, "x-courses-display": "installed" });
    later(2 * MINUTE);
    await signIn({ "user-agent": WINDOWS, "x-courses-display": "browser" });
    later(2 * MINUTE);
    await signIn({ "user-agent": "SomethingElse/1.0" });

    expect(await sessions()).toMatchObject([
      {
        device_browser: "safari",
        device_system: "iphone",
        device_installed: true,
      },
      {
        device_browser: "chrome",
        device_system: "windows",
        device_installed: false,
      },
      {
        device_browser: "unknown",
        device_system: "unknown",
        device_installed: null,
      },
    ]);
    const stored = await storedText();
    for (const text of ["Mozilla", "18_7", "SomethingElse", "198.51.100"]) {
      expect(stored).not.toContain(text);
    }
  });

  it("opened by the previous version get their device at the next sync, then once an hour at most", async () => {
    const cookie = await signIn();
    // As the previous version writes a session: without the new columns.
    await database.client.query(
      `update auth_sessions
       set device_browser = null, device_system = null, device_installed = null`,
    );
    later(MINUTE);

    await pull(cookie, {
      "user-agent": IPHONE,
      "x-courses-display": "installed",
    });
    const described = {
      device_browser: "safari",
      device_system: "iphone",
      device_installed: true,
      last_seen_at: clock,
    };
    expect(await sessions()).toMatchObject([described]);

    later(MINUTE);
    await pull(cookie, { "user-agent": WINDOWS });
    expect(await sessions()).toMatchObject([described]);

    // A device that no longer says whether it is installed changes nothing.
    later(60 * MINUTE);
    await pull(cookie, { "user-agent": IPHONE });
    expect(await sessions()).toMatchObject([
      { ...described, last_seen_at: clock },
    ]);
  });
});

describe("disconnecting a device from another one (ticket #220)", () => {
  const WIPE = { error: "unauthenticated", wipe: true };
  const REFUSED = { error: "unauthenticated" };

  async function list(cookie: string) {
    const response = await devices.list(
      post("/api/auth/devices", {}, { cookie }),
    );
    expect(response.status).toBe(200);
    return devicesSchema.parse(await response.json()).devices;
  }

  async function disconnect(cookie: string, body: unknown) {
    const response = await devices.disconnect(
      post("/api/auth/devices/disconnect", body, { cookie }),
    );
    return { status: response.status, body: await response.json() };
  }

  /** What the device of this cookie is told at its next sync. */
  async function told(cookie: string) {
    const response = await pull(cookie);
    return response.status === 200
      ? "open"
      : { status: response.status, body: await response.json() };
  }

  /** The identifier the list gives to the device of a cookie. */
  const idOfDevice = async (cookie: string) =>
    (await list(cookie)).find((device) => device.isCurrent)!.id;

  it("lists the devices of the member only, this one first, without address, token nor hash", async () => {
    const phone = await signInAs(CAMILLE);
    await signInAs(ALEX);
    const computer = await signInAs(CAMILLE);

    const response = await devices.list(
      post("/api/auth/devices", {}, { cookie: phone }),
    );
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({
      devices: [true, false].map((isCurrent) => ({
        id: expect.any(String),
        isCurrent,
        browser: "unknown",
        system: "unknown",
        isInstalled: false,
        connectedAt: expect.any(String),
        lastSeenAt: expect.any(String),
      })),
    });
    for (const cookie of [phone, computer]) {
      const token = cookie.split("=")[1]!;
      expect(text).not.toContain(token);
      expect(text).not.toContain(hashToken(token));
    }
    expect(text).not.toContain("example.test");
    expect(text).not.toContain(idOf(CAMILLE));
  });

  it("tells that device, and it only, to empty itself, each time it comes", async () => {
    const here = await signInAs(CAMILLE);
    const lost = await signInAs(CAMILLE);
    const other = await signInAs(CAMILLE);
    const id = await idOfDevice(lost);

    expect(await disconnect(here, { id })).toEqual({
      status: 200,
      body: { disconnected: [id] },
    });

    expect((await list(here)).map((device) => device.id)).not.toContain(id);
    expect(await told(lost)).toEqual({ status: 401, body: WIPE });
    expect(await told(lost)).toEqual({ status: 401, body: WIPE });
    const pushed = await sync.push(
      post("/api/sync/push", {}, { cookie: lost }),
    );
    expect(await pushed.json()).toEqual(WIPE);
    // Emptied, its page has the cookie erased.
    const signedOut = await auth.signOut(
      post("/api/auth/logout", {}, { cookie: lost }),
    );
    expect(signedOut.status).toBe(200);
    expect(await told(here)).toBe("open");
    expect(await told(other)).toBe("open");
  });

  it("disconnects all the others at once, never this one nor those of someone else", async () => {
    const here = await signInAs(CAMILLE);
    const others = [await signInAs(CAMILLE), await signInAs(CAMILLE)];
    const alex = await signInAs(ALEX);

    const { body } = await disconnect(here, { others: true });

    expect(body.disconnected).toHaveLength(2);
    for (const cookie of others) {
      expect(await told(cookie)).toEqual({ status: 401, body: WIPE });
    }
    expect(await told(here)).toBe("open");
    expect(await told(alex)).toBe("open");
  });

  it("answers the same, and does nothing, for this device, someone else's, an unknown one or one already over", async () => {
    const here = await signInAs(CAMILLE);
    const alex = await signInAs(ALEX);
    const over = await signInAs(CAMILLE);
    const overId = await idOfDevice(over);
    await auth.signOut(post("/api/auth/logout", {}, { cookie: over }));

    for (const id of [
      await idOfDevice(here),
      await idOfDevice(alex),
      newId(),
      overId,
    ]) {
      expect(await disconnect(here, { id })).toEqual({
        status: 200,
        body: { disconnected: [] },
      });
    }
    expect(await told(here)).toBe("open");
    expect(await told(alex)).toBe("open");
    expect(await told(over)).toEqual({ status: 401, body: REFUSED });
  });

  it("never tells to empty itself a device whose session ended any other way", async () => {
    const alex = await signInAs(ALEX);
    const signedOut = await signInAs(CAMILLE);
    await auth.signOut(post("/api/auth/logout", {}, { cookie: signedOut }));
    const replaced = await signInAs(CAMILLE);
    const { body } = await ask(CAMILLE);
    const current = (
      await verify(
        { challengeId: body.challengeId, code: codeOf(outbox.at(-1)!) },
        { cookie: replaced },
      )
    ).cookie!.split(";")[0]!;
    const unknown = `courses_session=${"a".repeat(43)}`;
    const refused = { status: 401, body: REFUSED };
    expect(await told(unknown)).toEqual(refused);
    expect(await told(signedOut)).toEqual(refused);
    expect(await told(replaced)).toEqual(refused);

    // Taken out of the environment.
    const members = config.members;
    config = { ...config, members: members.slice(0, 1) };
    expect(await told(alex)).toEqual(refused);
    config = { ...config, members };
    expect(await told(alex)).toEqual(refused);

    // Expired; nothing can be asked of it from then on.
    const here = await signInAs(ALEX);
    later(89 * DAY);
    expect(await told(here)).toBe("open");
    later(2 * DAY);
    expect(await told(current)).toEqual(refused);
    expect((await disconnect(here, { others: true })).body).toEqual({
      disconnected: [],
    });
    expect(await told(current)).toEqual(refused);

    // The secret changed.
    config = readAuthConfig({
      NODE_ENV: "test",
      AUTH_SECRET: "another-test-secret-".padEnd(40, "y"),
      AUTH_MEMBERS: JSON.stringify({ [CAMILLE]: "Camille", [ALEX]: "Alex" }),
    });
    expect(await told(here)).toEqual(refused);
  });

  it("remembers it until the session would have expired, then refuses as any other", async () => {
    const here = await signInAs(CAMILLE);
    const lost = await signInAs(CAMILLE);
    await disconnect(here, { others: true });

    // Each request for a code forgets what no longer counts.
    later(89 * DAY);
    await ask(CAMILLE);
    expect(await told(lost)).toEqual({ status: 401, body: WIPE });
    later(3 * DAY);
    await ask(CAMILLE);
    expect(await told(lost)).toEqual({ status: 401, body: REFUSED });
  });

  it("cannot be asked in the database for a session still open", async () => {
    await signInAs(CAMILLE);
    await expect(
      database.client.query("update auth_sessions set wipe_requested = true"),
    ).rejects.toThrow("auth_sessions_wipe_only_revoked");
  });

  it("is refused without a session, before the body is read, and from another site", async () => {
    for (const route of [devices.list, devices.disconnect]) {
      const request = post("/api/auth/devices", { others: true });
      const response = await route(request);
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual(REFUSED);
      expect(request.bodyUsed).toBe(false);
    }
    const here = await signInAs(CAMILLE);
    const other = await signInAs(CAMILLE);
    const response = await devices.disconnect(
      post(
        "/api/auth/devices/disconnect",
        { others: true },
        { cookie: here, origin: "https://evil.example" },
      ),
    );
    expect(response.status).toBe(403);
    expect(await told(other)).toBe("open");
  });

  it("answers that the service is unavailable, never a refusal, when the database fails", async () => {
    const cookie = await signInAs(CAMILLE);
    const broken = createDeviceRoutes({
      db: () => ({
        query: () => Promise.reject(new Error("connection refused")),
      }),
      guard: async () => ({ userId: idOf(CAMILLE), displayName: "Camille" }),
    });
    for (const route of [broken.list, broken.disconnect]) {
      const response = await route(
        post("/api/auth/devices", { others: true }, { cookie }),
      );
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: "unavailable" });
    }
  });

  it("refuses a request that does not say plainly which device", async () => {
    const here = await signInAs(CAMILLE);
    const other = await signInAs(CAMILLE);
    const id = await idOfDevice(other);

    for (const body of [
      {},
      { others: false },
      { others: "true" },
      { id: "x" },
      { id, others: true },
      { id, more: "x".repeat(2000) },
      null,
    ]) {
      expect(await disconnect(here, body)).toEqual({
        status: 400,
        body: { error: "invalid_request" },
      });
    }
    expect(await told(other)).toBe("open");
  });
});

describe("a code used on a device that holds another account", () => {
  it("opens no session, and leaves the one of the device as it is", async () => {
    const camille = await signIn();
    for (const how of ["code", "link"] as const) {
      const { body } = await ask(ALEX);
      const email = outbox.at(-1)!;
      const answer = await verify(
        {
          account: CAMILLE,
          ...(how === "code"
            ? { challengeId: body.challengeId, code: codeOf(email) }
            : { token: tokenOf(email) }),
        },
        { cookie: camille },
      );

      expect(answer).toMatchObject({
        status: 409,
        body: { error: "other_account" },
        cookie: null,
      });
      expect(await sessionCount()).toBe(1);
      expect((await pull(camille)).status).toBe(200);
      later(2 * MINUTE);
    }
  });

  it("opens one for the account the device holds, however it is written", async () => {
    const { body } = await ask(CAMILLE);

    const answer = await verify({
      account: " Camille@EXAMPLE.test",
      challengeId: body.challengeId,
      code: codeOf(outbox.at(-1)!),
    });
    expect(answer.status).toBe(200);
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

  it("a request the application did not make, without ending nor locking the session (ticket #254)", async () => {
    const cookie = await signIn();
    later(2 * MINUTE);
    const other = await signIn();
    outbox = [];
    const bodies = {
      sync: { schemaVersion: SYNC_SCHEMA_VERSION, cursor: 0 },
      others: { others: true },
      email: { email: CAMILLE },
    };
    const calls: [(request: Request) => Promise<Response>, unknown][] = [
      [sync.pull, bodies.sync],
      [sync.push, bodies.sync],
      [devices.list, {}],
      [devices.disconnect, bodies.others],
      [auth.request, bodies.email],
      [auth.verify, bodies.email],
      [auth.signOut, {}],
    ];
    for (const [route, body] of calls) {
      for (const [status, error, headers] of [
        [403, "forbidden_origin", { origin: "null" }],
        [415, "invalid_request", { "content-type": "text/plain" }],
      ] as const) {
        const request = post("/api", body, { cookie, ...headers });
        const response = await route(request);
        // Never a 401, the only answer that locks a device.
        expect(response.status).toBe(status);
        expect(await response.json()).toEqual({ error });
        expect(response.headers.getSetCookie()).toEqual([]);
        expect(request.bodyUsed).toBe(false);
      }
    }
    expect(outbox).toEqual([]);
    expect((await pull(cookie)).status).toBe(200);
    expect((await pull(other)).status).toBe(200);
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

describe("the notice of a new sign-in (ticket #255)", () => {
  const IPHONE = {
    "user-agent":
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1",
  };
  const notices = () =>
    outbox.filter(({ subject }) => subject.startsWith("Nouvelle connexion"));
  const settle = () => Promise.all(deferred.splice(0));
  const withAdmin = (email: string) => {
    config = {
      ...config,
      admin: config.members.find((member) => member.email === email)!,
    };
  };

  it("goes to the member only without an administrator, by the code or by the link", async () => {
    await signIn(IPHONE);
    await settle();
    expect(notices().map(({ to }) => to)).toEqual([CAMILLE]);
    expect(notices()[0]!.text).toContain(
      "à votre compte : Safari sur iPhone, le 20 décembre 2026 à 11:00 (heure de Paris).",
    );

    later(2 * MINUTE);
    await ask(CAMILLE);
    expect((await verify({ token: tokenOf(outbox.at(-1)!) })).status).toBe(200);
    await settle();
    expect(notices().map(({ to }) => to)).toEqual([CAMILLE, CAMILLE]);
  });

  it("goes to the administrator too, in a message of their own", async () => {
    withAdmin(ALEX);
    await signIn(IPHONE);
    await settle();

    const [toMember, toAdmin] = notices();
    expect(notices()).toHaveLength(2);
    expect(toMember!.to).toBe(CAMILLE);
    expect(toAdmin!.to).toBe(ALEX);
    expect(toAdmin!.text).toContain("au compte de Camille : Safari sur iPhone");
    // Neither shows the address of the other, nor anything that signs in.
    const texts = notices().map(({ text, html }) => text + html);
    for (const text of texts) {
      expect(text).not.toMatch(/@|https?:|\d{6}|198\.51/);
    }
  });

  it("goes once when the administrator is the one who signs in", async () => {
    withAdmin(CAMILLE);
    await signIn();
    await settle();
    expect(notices().map(({ to }) => to)).toEqual([CAMILLE]);
  });

  it("does not go without a session: a wrong code, a code used twice, another account, an address without account", async () => {
    withAdmin(ALEX);
    const other = await ask(CAMILLE);
    expect(
      (
        await verify({
          challengeId: other.body.challengeId,
          code: codeOf(outbox.at(-1)!),
          account: ALEX,
        })
      ).status,
    ).toBe(409);
    later(61_000);
    const { challengeId } = (await ask(CAMILLE)).body;
    const code = codeOf(outbox.at(-1)!);
    const wrong = code === "000000" ? "111111" : "000000";
    expect((await verify({ challengeId, code: wrong })).status).toBe(400);
    const unknown = await ask(INTRUDER);
    expect(
      (await verify({ challengeId: unknown.body.challengeId, code })).status,
    ).toBe(400);
    await settle();
    expect(notices()).toEqual([]);

    expect((await verify({ challengeId, code })).status).toBe(200);
    expect((await verify({ challengeId, code })).status).toBe(410);
    await settle();
    expect(notices().map(({ to }) => to)).toEqual([CAMILLE, ALEX]);
  });

  it("does not go when the session could not be written", async () => {
    const { body } = await ask(CAMILLE);
    const code = codeOf(outbox[0]!);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const query = runtime.client.query.bind(runtime.client);
    let commits = 0;
    vi.spyOn(runtime.client, "query").mockImplementation(((
      ...args: Parameters<typeof query>
    ) => {
      // The second commit is the one of the session.
      if (String(args[0]) === "commit" && ++commits === 2) {
        return Promise.reject(new Error("the connection was lost"));
      }
      return query(...args);
    }) as typeof query);

    expect((await verify({ challengeId: body.challengeId, code })).status).toBe(
      503,
    );
    expect(commits).toBe(2);
    vi.restoreAllMocks();
    await settle();
    expect(notices()).toEqual([]);
    expect(await sessionCount()).toBe(0);
  });

  it("holds back neither the sign-in nor the other message when it fails, and the log names the failure only", async () => {
    withAdmin(ALEX);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { body } = await ask(CAMILLE);
    const code = codeOf(outbox[0]!);
    const deliver = send;
    send = async (message) => {
      if (message.to === CAMILLE) throw new MailError("Resend answered 500");
      await deliver(message);
    };
    const signedIn = await verify({ challengeId: body.challengeId, code });
    await settle();

    expect(signedIn.status).toBe(200);
    expect((await pull(signedIn.cookie!.split(";")[0])).status).toBe(200);
    expect(notices().map(({ to }) => to)).toEqual([ALEX]);
    expect(error.mock.calls).toEqual([
      [
        "Sign-in: the notice of a new sign-in could not be sent (Resend answered 500)",
      ],
    ]);
  });

  it("does not hold the answer", async () => {
    const { body } = await ask(CAMILLE);
    const code = codeOf(outbox[0]!);
    send = () => new Promise<void>(() => {});
    expect((await verify({ challengeId: body.challengeId, code })).status).toBe(
      200,
    );
    expect(deferred).toHaveLength(1);
    deferred = [];
  });
});

it("keeps the default pace", () => {
  expect(DEFAULT_LIMITS).toEqual({
    resendDelaySeconds: 60,
    perPairPerHour: 5,
    perPairPerDay: 10,
    perAddressPerHour: 10,
    perAddressPerDay: 20,
    perOriginPerHour: 20,
    failuresPerHour: 30,
  });
});

/** A mutation as a device sends it. */
function mutation(
  input: Pick<PushedMutation, "table" | "rowId" | "type" | "fields"> &
    Partial<PushedMutation>,
): PushedMutation {
  return {
    id: newId(),
    baseVersion: 0,
    knownVersion: 0,
    actedAt: clock.toISOString(),
    ...input,
  };
}

async function pushAs(
  cookie: string,
  deviceId: string,
  mutations: PushedMutation[],
): Promise<{ status: number; results: string[] }> {
  const response = await sync.push(
    post(
      "/api/sync/push",
      { schemaVersion: SYNC_SCHEMA_VERSION, deviceId, mutations },
      { cookie },
    ),
  );
  if (response.status !== 200) return { status: response.status, results: [] };
  const { results } = (await response.json()) as {
    results: { status: string }[];
  };
  return { status: 200, results: results.map((result) => result.status) };
}

async function versionOf(dishId: string): Promise<number> {
  const { rows } = await database.client.query<{ server_version: string }>(
    "select server_version from dishes where id = $1",
    [dishId],
  );
  return Number(rows[0]!.server_version);
}

async function signInAs(email: string): Promise<string> {
  const { body } = await ask(email);
  const signedIn = await verify({
    challengeId: body.challengeId,
    code: codeOf(outbox.at(-1)!),
  });
  expect(signedIn.status).toBe(200);
  later(2 * MINUTE);
  return signedIn.cookie!.split(";")[0]!;
}

describe("the members of the family, in AUTH_MEMBERS (ticket #135)", () => {
  const SAM = "sam@example.test";
  const NOA = "noa@example.test";

  beforeEach(() => {
    // Read as the server reads it.
    config = {
      ...config,
      members: readAuthConfig({
        NODE_ENV: "test",
        AUTH_SECRET: SECRET,
        AUTH_MEMBERS: JSON.stringify({
          [CAMILLE]: "Camille",
          [ALEX]: "Alex",
          [SAM]: "Sam",
          [NOA]: "Noa",
        }),
      }).members,
    };
  });

  it("signs in a third and a fourth member, each under the account of its address", async () => {
    const sam = await signInAs(SAM);
    const noa = await signInAs(NOA);
    const camille = await signInAs(CAMILLE);

    for (const cookie of [sam, noa, camille]) {
      expect((await pull(cookie)).status).toBe(200);
    }
    const { rows } = await database.client.query<{ member_id: string }>(
      "select member_id from auth_sessions order by created_at",
    );
    expect(rows.map((row) => row.member_id)).toEqual([
      idOf(SAM),
      idOf(NOA),
      idOf(CAMILLE),
    ]);
    // Every device can name the author of a conflict, whoever it is.
    const { members } = await (await pull(camille)).json();
    expect(members).toEqual(
      expect.arrayContaining([
        { id: idOf(CAMILLE), displayName: "Camille" },
        { id: idOf(SAM), displayName: "Sam" },
        { id: idOf(NOA), displayName: "Noa" },
      ]),
    );
  });

  it("lets a third and a fourth member write as the first two", async () => {
    const sam = await signInAs(SAM);
    const noa = await signInAs(NOA);
    const dishId = newId();

    expect(
      await pushAs(sam, newId(), [
        mutation({
          table: "dishes",
          rowId: dishId,
          type: "create",
          fields: fields.dish("Taboulé"),
        }),
      ]),
    ).toEqual({ status: 200, results: ["applied"] });
    expect(
      await pushAs(noa, newId(), [
        mutation({
          table: "dishes",
          rowId: dishId,
          type: "update",
          fields: { name: "Taboulé libanais" },
          baseVersion: await versionOf(dishId),
          knownVersion: await versionOf(dishId),
        }),
      ]),
    ).toEqual({ status: 200, results: ["applied"] });
  });

  it("answers an address taken out of the table as an address without account, and ends its session", async () => {
    const cookie = await signInAs(SAM);
    outbox = [];
    config = {
      ...config,
      members: config.members.filter((member) => member.email !== SAM),
    };

    // Its device locks at its next sync, and keeps what it holds (#116).
    expect((await pull(cookie)).status).toBe(401);
    // Its address now gets what any address without account gets, and the
    // others keep signing in.
    const taken = await shapeOf(await askFor(SAM));
    const member = await shapeOf(await askFor(NOA));
    expect(taken).toEqual(member);
    expect(outbox.map((message) => message.to)).toEqual([NOA]);
  });

  it("gives back the same account to an address taken out then put back", async () => {
    const before = await signInAs(SAM);
    const members = config.members;
    config = { ...config, members: members.filter((m) => m.email !== SAM) };
    expect((await pull(before)).status).toBe(401);
    config = { ...config, members };

    // The session ended for good: only a new code opens another (#220).
    expect((await pull(before)).status).toBe(401);
    const again = await signInAs(SAM);
    const { rows } = await database.client.query<{ member_id: string }>(
      "select distinct member_id from auth_sessions",
    );
    expect(rows).toEqual([{ member_id: idOf(SAM) }]);
    expect((await pull(again)).status).toBe(200);
  });
});

describe("a variable of the members that cannot be read (ticket #135)", () => {
  const BROKEN = {
    NODE_ENV: "production",
    AUTH_SECRET: SECRET,
    AUTH_MEMBERS: '{"camille@example.test": "Camille",',
  };

  it("answers 503 to sign-in, and names the variable in the log without its content", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    readConfig = () => readAuthConfig(BROKEN);

    const response = await askFor(CAMILLE);

    expect(response.status).toBe(503);
    expect(outbox).toEqual([]);
    const logged = JSON.stringify(error.mock.calls);
    expect(logged).toContain("AUTH_MEMBERS is not valid JSON");
    expect(logged).not.toContain("camille");
    expect(logged).not.toContain("Camille");
  });

  it("does not lock the devices: the guard, reading the environment itself, answers that the service is unavailable, not 401", async () => {
    const cookie = await signInAs(CAMILLE);
    vi.spyOn(console, "error").mockImplementation(() => {});
    // The guard as the application calls it: no members given, read from
    // the environment.
    const guarded = createSyncRoutes(connect, (request) =>
      requireSession(request, { db: runtime.client, now: clock }),
    );
    const pullWith = () =>
      guarded.pull(
        post(
          "/api/sync/pull",
          { schemaVersion: SYNC_SCHEMA_VERSION, cursor: 0 },
          { cookie },
        ),
      );
    vi.stubEnv("AUTH_SECRET", SECRET);

    // Read from the environment, the members give the accounts the routes
    // gave: the session holds.
    vi.stubEnv(
      "AUTH_MEMBERS",
      JSON.stringify({ [ALEX]: "Alex", [CAMILLE]: "Camille" }),
    );
    expect((await pullWith()).status).toBe(200);

    // Unreadable: unavailable, neither open nor refused.
    vi.stubEnv("AUTH_MEMBERS", BROKEN.AUTH_MEMBERS);
    expect((await pullWith()).status).toBe(503);
    vi.stubEnv("AUTH_MEMBERS", "");
    expect((await pullWith()).status).toBe(503);
  });
});

describe("a change of AUTH_SECRET (ticket #135)", () => {
  it("gives everyone a new account and loses nothing: one refusal, a code with the same address, the waiting changes applied, the old conflicts still named", async () => {
    const before = readAuthConfig({
      NODE_ENV: "test",
      AUTH_SECRET: SECRET,
      AUTH_MEMBERS: JSON.stringify({ [CAMILLE]: "Camille", [ALEX]: "Alex" }),
    });
    config = before;
    const phone = newId();
    const camille = await signInAs(CAMILLE);
    const alex = await signInAs(ALEX);
    const dishId = newId();
    await pushAs(camille, phone, [
      mutation({
        table: "dishes",
        rowId: dishId,
        type: "create",
        fields: fields.dish("Gratin"),
      }),
    ]);
    const created = await versionOf(dishId);
    await pushAs(camille, phone, [
      mutation({
        table: "dishes",
        rowId: dishId,
        type: "update",
        fields: { name: "Gratin dauphinois" },
        baseVersion: created,
        knownVersion: created,
      }),
    ]);
    // A conflict in the name of Alex, under the account of the old secret.
    expect(
      await pushAs(alex, newId(), [
        mutation({
          table: "dishes",
          rowId: dishId,
          type: "update",
          fields: { name: "Gratin savoyard" },
          baseVersion: created,
          knownVersion: created,
        }),
      ]),
    ).toEqual({ status: 200, results: ["conflict"] });
    const renamed = await versionOf(dishId);
    const waiting = [
      mutation({
        table: "dishes",
        rowId: dishId,
        type: "update",
        fields: { name: "Gratin du dimanche" },
        baseVersion: renamed,
        knownVersion: renamed,
      }),
    ];

    // The new secret.
    const NEW_SECRET = "another-test-secret-".padEnd(40, "y");
    config = readAuthConfig({
      NODE_ENV: "test",
      AUTH_SECRET: NEW_SECRET,
      AUTH_MEMBERS: JSON.stringify({ [CAMILLE]: "Camille", [ALEX]: "Alex" }),
    });
    const oldAlex = before.members.find((member) => member.email === ALEX)!.id;
    expect(config.members.map((member) => member.id)).not.toContain(oldAlex);

    expect((await pull(camille)).status).toBe(401);
    expect((await pushAs(camille, phone, waiting)).status).toBe(401);
    const after = await signInAs(CAMILLE);
    expect(await pushAs(after, phone, waiting)).toEqual({
      status: 200,
      results: ["applied"],
    });
    const { rows } = await database.client.query<{
      name: string;
      conflict_by: string | null;
    }>(
      "select name, conflict_by from dishes where id = $1 or conflict_of = $1 order by name",
      [dishId],
    );
    expect(rows).toEqual([
      { name: "Gratin du dimanche", conflict_by: null },
      { name: "Gratin savoyard", conflict_by: oldAlex },
    ]);
    const { members } = await (await pull(after)).json();
    expect(members).toContainEqual({ id: oldAlex, displayName: "Alex" });
  });
});

describe("the two accounts of before, at the switch to AUTH_MEMBERS (ticket #135)", () => {
  // What the previous version computed: one account per number.
  const LEGACY = {
    camille: deterministicId("member", "1"),
    alex: deterministicId("member", "2"),
  };

  it("lose nothing: one refusal, a code with the same address, the waiting changes applied, the old conflicts still named", async () => {
    expect(LEGACY).toEqual({
      camille: "cd03fef5-0e72-593d-b28e-df9095dddf44",
      alex: "6f28a9c1-41e2-5915-9160-563979b534ff",
    });
    // The previous version: members by number.
    config = {
      ...config,
      members: [
        { id: LEGACY.camille, email: CAMILLE, displayName: "Camille" },
        { id: LEGACY.alex, email: ALEX, displayName: "Alex" },
      ],
    };
    const phone = newId();
    const laptop = newId();
    const camille = await signInAs(CAMILLE);
    const alex = await signInAs(ALEX);
    const dishId = newId();
    await pushAs(camille, phone, [
      mutation({
        table: "dishes",
        rowId: dishId,
        type: "create",
        fields: fields.dish("Gratin"),
      }),
    ]);
    const created = await versionOf(dishId);
    // A conflict recorded before the switch, in the name of Alex.
    await pushAs(camille, phone, [
      mutation({
        table: "dishes",
        rowId: dishId,
        type: "update",
        fields: { name: "Gratin dauphinois" },
        baseVersion: created,
        knownVersion: created,
      }),
    ]);
    expect(
      await pushAs(alex, laptop, [
        mutation({
          table: "dishes",
          rowId: dishId,
          type: "update",
          fields: { name: "Gratin savoyard" },
          baseVersion: created,
          knownVersion: created,
        }),
      ]),
    ).toEqual({ status: 200, results: ["conflict"] });

    // Changes made on the phone before the switch, not sent yet; the first
    // one was sent, but its answer was lost.
    const renamed = await versionOf(dishId);
    const lost = mutation({
      table: "dishes",
      rowId: dishId,
      type: "update",
      fields: { name: "Gratin du dimanche" },
      baseVersion: renamed,
      knownVersion: renamed,
    });
    expect(await pushAs(camille, phone, [lost])).toEqual({
      status: 200,
      results: ["applied"],
    });
    const otherDish = newId();
    const waiting = [
      lost,
      mutation({
        table: "dishes",
        rowId: dishId,
        type: "update",
        fields: { recipeUrl: "https://recettes.example.test/gratin" },
        baseVersion: renamed,
        knownVersion: renamed,
      }),
      mutation({
        table: "dishes",
        rowId: otherDish,
        type: "create",
        fields: fields.dish("Soupe"),
      }),
    ];

    // The switch: the members in AUTH_MEMBERS.
    config = {
      ...config,
      members: readAuthConfig({
        NODE_ENV: "test",
        AUTH_SECRET: SECRET,
        AUTH_MEMBERS: JSON.stringify({ [ALEX]: "Alex", [CAMILLE]: "Camille" }),
      }).members,
    };
    expect(config.members.map((member) => member.id)).not.toContain(
      LEGACY.camille,
    );

    // The session of before is refused: the device locks, keeping it all.
    expect((await pull(camille)).status).toBe(401);
    expect((await pushAs(camille, phone, waiting)).status).toBe(401);
    // A code with the same address opens the account of the address.
    const after = await signInAs(CAMILLE);
    const { rows } = await database.client.query<{ member_id: string }>(
      "select member_id from auth_sessions where revoked_at is null order by created_at desc limit 1",
    );
    expect(rows[0]!.member_id).toBe(idOf(CAMILLE));

    // What waited leaves: neither refused, nor in conflict with itself, the
    // change already applied not applied twice.
    expect(await pushAs(after, phone, waiting)).toEqual({
      status: 200,
      results: ["applied", "applied", "applied"],
    });
    const { rows: dishes } = await database.client.query<{
      id: string;
      name: string;
      recipe_url: string | null;
      conflict_of: string | null;
      conflict_by: string | null;
    }>(
      "select id, name, recipe_url, conflict_of, conflict_by from dishes where id = any($1) or conflict_of = $2 order by name",
      [[dishId, otherDish], dishId],
    );
    expect(dishes).toEqual([
      {
        id: dishId,
        name: "Gratin du dimanche",
        recipe_url: "https://recettes.example.test/gratin",
        conflict_of: null,
        conflict_by: null,
      },
      expect.objectContaining({
        name: "Gratin savoyard",
        conflict_of: dishId,
        conflict_by: LEGACY.alex,
      }),
      expect.objectContaining({ id: otherDish, name: "Soupe" }),
    ]);

    // The conflict of before still names its author on every device.
    const { members } = await (await pull(after)).json();
    expect(members).toEqual(
      expect.arrayContaining([
        { id: LEGACY.alex, displayName: "Alex" },
        { id: idOf(CAMILLE), displayName: "Camille" },
      ]),
    );
  });
});

describe("how long the database may work for a request (ticket #253)", () => {
  it("bounds every statement of the sign-in, the session and the devices", async () => {
    const asked = vi.spyOn(runtime.client, "query");

    const cookie = await signIn();
    expect((await pull(cookie)).status).toBe(200);
    const list = await devices.list(post("/api/auth/devices", {}, { cookie }));
    expect(list.status).toBe(200);
    await auth.signOut(post("/api/auth/logout", {}, { cookie }));

    let bounded = false;
    const unbounded: string[] = [];
    let statements = 0;
    for (const [query] of asked.mock.calls as unknown as [string][]) {
      const sql = query.trim();
      if (sql.startsWith("begin")) {
        bounded = sql.includes("set local statement_timeout = 5000");
      } else if (/^(commit|rollback)$/.test(sql)) {
        bounded = false;
      } else {
        statements += 1;
        if (!bounded) unbounded.push(sql);
      }
    }
    expect(unbounded).toEqual([]);
    expect(statements).toBeGreaterThan(10);
  });

  it("keeps a try spent, and the code usable, when the session cannot be opened", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { body } = await ask(CAMILLE);
    const { challengeId } = body;
    const code = codeOf(outbox.at(-1)!);
    const triesLeft = async () =>
      (
        await database.client.query(
          "select attempts_left, consumed_at from auth_challenges where id = $1",
          [challengeId],
        )
      ).rows[0];
    const { attempts_left: before } = await triesLeft();
    // The database fails once, as the session is written.
    const query = runtime.client.query.bind(runtime.client) as (
      ...args: unknown[]
    ) => Promise<unknown>;
    let failed = false;
    const spy = vi.spyOn(runtime.client, "query").mockImplementation(((
      ...args: unknown[]
    ) => {
      if (!failed && String(args[0]).includes("insert into auth_sessions")) {
        failed = true;
        return query("select 1 / 0");
      }
      return query(...args);
    }) as never);

    expect((await verify({ challengeId, code })).status).toBe(503);
    expect(failed).toBe(true);
    expect(await sessionCount()).toBe(0);
    expect(await triesLeft()).toEqual({
      attempts_left: before - 1,
      consumed_at: null,
    });

    // The same code then opens one session, and only one.
    expect((await verify({ challengeId, code })).status).toBe(200);
    expect((await verify({ challengeId, code })).status).toBe(410);
    expect(await sessionCount()).toBe(1);
    spy.mockRestore();
    errors.mockRestore();
  });
});
