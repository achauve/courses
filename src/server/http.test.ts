// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  TOO_LARGE,
  answer,
  clientOrigin,
  readJson,
  readSmallJson,
  refuseForeignRequest,
} from "./http";

const LIMIT = 100;

function post(
  body: BodyInit | null,
  headers: Record<string, string> = {},
): Request {
  return new Request("http://localhost:3000/", {
    method: "POST",
    headers,
    body,
    duplex: "half",
  } as RequestInit);
}

/** A body that never ends, in pieces of 40 bytes; `read` counts them. */
function endless() {
  const state = { read: 0, cancelled: false };
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        state.read += 1;
        controller.enqueue(new Uint8Array(40).fill(0x20));
      },
      cancel() {
        state.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { state, stream };
}

describe("answer", () => {
  it("is never stored, and sends a header given twice twice", () => {
    const response = answer(200, {}, [
      ["Set-Cookie", "a=1"],
      ["Set-Cookie", "b=2"],
    ]);

    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
  });
});

describe("clientOrigin", () => {
  const of = (address?: string) =>
    clientOrigin(
      post(null, address === undefined ? {} : { "x-real-ip": address }),
    );

  it.each([
    ["203.0.113.7", "203.0.113.7"],
    [" 203.0.113.7 ", "203.0.113.7"],
    ["::ffff:203.0.113.7", "203.0.113.7"],
    ["2001:db8:1:2:3:4:5:6", "2001:db8:1:2::/64"],
    ["2001:0DB8:0001:0002::9", "2001:db8:1:2::/64"],
    ["2001:db8::1", "2001:db8:0:0::/64"],
    ["2001:db8::2:3:4:5:6", "2001:db8:0:2::/64"],
    ["::1", "0:0:0:0::/64"],
    ["fe80::1%eth0", "fe80:0:0:0::/64"],
    ["64:ff9b::192.0.2.33", "64:ff9b:0:0::/64"],
    ["not an address", "not an address"],
    ["", "unknown"],
    [undefined, "unknown"],
  ])("gives of %j the origin %j", (address, origin) => {
    expect(of(address)).toBe(origin);
  });
});

describe("refuseForeignRequest", () => {
  afterEach(() => vi.unstubAllEnvs());

  const ours = {
    host: "courses.example",
    origin: "https://courses.example",
    "content-type": "application/json",
  };
  const without = (name: keyof typeof ours) => {
    const headers: Record<string, string> = { ...ours };
    delete headers[name];
    return headers;
  };

  it("lets through what the application sends", () => {
    for (const headers of [
      ours,
      { ...ours, "content-type": "Application/JSON; charset=utf-8" },
      // Behind a proxy, which gives the host the browser asked for.
      { ...ours, host: "internal", "x-forwarded-host": "courses.example" },
    ]) {
      expect(refuseForeignRequest(post("{}", headers))).toBeNull();
    }
  });

  describe("in local mode, on a production build", () => {
    const from = (origin: string, more: Record<string, string> = {}) =>
      refuseForeignRequest(
        post("{}", { ...ours, host: new URL(origin).host, origin, ...more }),
      );
    const LOCAL_MODE = {
      NODE_ENV: "production",
      VERCEL_ENV: undefined,
      APP_URL: "http://localhost:3000",
    };
    const stub = (env: Record<string, string | undefined>) => {
      for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    };

    it.each([
      "http://localhost:3000",
      // Another port: the end-to-end tests that release a second version.
      "http://127.0.0.1:49152",
      "http://[::1]:3000",
    ])("answers a page of this machine: %s", (origin) => {
      stub(LOCAL_MODE);
      expect(from(origin)).toBeNull();
    });

    it.each([
      "https://courses.example",
      "http://192.0.2.10:3000",
      "http://localhost.example:3000",
    ])("answers no other page: %s", async (origin) => {
      stub(LOCAL_MODE);
      const forwarded: Record<string, string> = {
        host: "localhost:3000",
        "x-forwarded-host": new URL(origin).host,
      };
      for (const more of [{}, forwarded]) {
        const refusal = from(origin, more);
        // Never a 401, which could lock a device.
        expect(refusal?.status).toBe(403);
        expect(await refusal?.json()).toEqual({ error: "forbidden_origin" });
      }
    });

    it.each([
      ["in development", { NODE_ENV: "development" }],
      ["with the address of the application", { APP_URL: ours.origin }],
      ["on Vercel", { VERCEL_ENV: "production" }],
    ])("changes nothing %s", (_name, env) => {
      stub({ ...LOCAL_MODE, ...env });
      expect(from(ours.origin)).toBeNull();
    });
  });

  it.each([
    ["of another site", { ...ours, origin: "https://other.example" }],
    ["of another port", { ...ours, origin: "https://courses.example:8443" }],
    ["of no site in particular", { ...ours, origin: "null" }],
    ["without an origin", without("origin")],
  ])("refuses a request %s", async (_name, headers) => {
    const response = refuseForeignRequest(post("{}", headers))!;

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "forbidden_origin" });
  });

  it.each([
    ["text", { ...ours, "content-type": "text/plain" }],
    ["a form", { ...ours, "content-type": "multipart/form-data" }],
    ["almost JSON", { ...ours, "content-type": "application/json-seq" }],
    [
      "JSON in a parameter",
      { ...ours, "content-type": "text/plain; application/json" },
    ],
  ])("refuses a body announced as %s", async (_name, headers) => {
    const response = refuseForeignRequest(post("{}", headers))!;

    expect(response.status).toBe(415);
    expect(await response.json()).toEqual({ error: "invalid_request" });
  });

  it("refuses a body that announces nothing", () => {
    const bytes = new TextEncoder().encode("{}");
    expect(
      refuseForeignRequest(post(bytes, without("content-type")))!.status,
    ).toBe(415);
  });
});

describe("readSmallJson", () => {
  it("reads a body up to the limit, not one byte more", async () => {
    const text = JSON.stringify({ a: "x".repeat(LIMIT - 8) });
    expect(text).toHaveLength(LIMIT);

    expect(await readSmallJson(post(text), LIMIT)).toEqual(JSON.parse(text));
    expect(await readSmallJson(post(`${text} `), LIMIT)).toBeUndefined();
  });

  it("counts bytes, and reads a character cut between two pieces", async () => {
    const bytes = new TextEncoder().encode('{"a":"é"}');
    const pieces = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
        controller.close();
      },
    });

    expect(await readSmallJson(post(pieces), bytes.length)).toEqual({ a: "é" });
    expect(
      await readSmallJson(post('{"a":"é"}'), bytes.length - 1),
    ).toBeUndefined();
  });

  it("does not read a body that states a larger length", async () => {
    const { state, stream } = endless();

    expect(
      await readSmallJson(post(stream, { "content-length": "101" }), LIMIT),
    ).toBeUndefined();
    expect(state.read).toBe(0);
  });

  it("stops at the limit when the length is missing or wrong", async () => {
    for (const headers of [undefined, { "content-length": "10" }]) {
      const { state, stream } = endless();

      expect(await readSmallJson(post(stream, headers), LIMIT)).toBeUndefined();
      expect(state).toEqual({ read: 3, cancelled: true });
    }
  });

  it("gives nothing for a body that is missing, cut or not JSON", async () => {
    const cut = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error("cut"));
      },
    });
    for (const body of [null, "", "not json", '{"a":', cut]) {
      expect(await readSmallJson(post(body), LIMIT)).toBeUndefined();
    }
  });
});

describe("readJson", () => {
  it("tells a body that is too large from one that is not JSON", async () => {
    const { stream } = endless();

    expect(await readJson(post('{"a":1}'), LIMIT)).toEqual({ a: 1 });
    expect(await readJson(post("{ nope"), LIMIT)).toBeUndefined();
    expect(await readJson(post(null), LIMIT)).toBeUndefined();
    expect(await readJson(post(" ".repeat(LIMIT + 1)), LIMIT)).toBe(TOO_LARGE);
    expect(await readJson(post(stream), LIMIT)).toBe(TOO_LARGE);
  });
});
