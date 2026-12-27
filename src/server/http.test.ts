// @vitest-environment node
import { describe, expect, it } from "vitest";

import { TOO_LARGE, readJson, readSmallJson } from "./http";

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
