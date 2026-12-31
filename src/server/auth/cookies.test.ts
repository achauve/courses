// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearedPreviousCookie,
  clearedSessionCookies,
  readCookie,
  readSessionToken,
  sessionCookie,
  sessionEnd,
} from "./cookies";

const TOKEN = "b".repeat(43);
const OTHER = "c".repeat(43);
const at = (url: string, cookie?: string) =>
  new Request(url, cookie ? { headers: { cookie } } : {});

const PREFIXED = `__Host-courses_session=${TOKEN}; Path=/; Max-Age=7776000; HttpOnly; SameSite=Lax; Secure`;
const PLAIN = `courses_session=${TOKEN}; Path=/; Max-Age=7776000; HttpOnly; SameSite=Lax`;

/** The environment of a server: a production build unless a test says. */
function serverWith(env: Record<string, string | undefined>) {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("APP_URL", undefined);
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
}

beforeEach(() => serverWith({ APP_URL: "https://courses.example.test" }));
afterEach(() => vi.unstubAllEnvs());

describe("session cookie", () => {
  it("is held to this host, HttpOnly, SameSite=Lax, Secure, for 90 days", () => {
    expect(sessionCookie(TOKEN)).toBe(PREFIXED);
  });

  it.each([
    ["localhost", { APP_URL: "http://localhost:3000" }],
    ["127.0.0.1", { APP_URL: "http://127.0.0.1:3000" }],
    ["[::1]", { APP_URL: "http://[::1]:3000" }],
    ["the development server", { NODE_ENV: "development" }],
    [
      "the development server, whatever the address of the link",
      { NODE_ENV: "development", APP_URL: "https://courses.example.test" },
    ],
  ])(
    "is not Secure, nor prefixed, on plain HTTP on this machine: %s",
    (_name, env) => {
      serverWith(env);
      expect(sessionCookie(TOKEN)).toBe(PLAIN);
    },
  );

  it.each([
    ["an http address of another machine", "http://courses.example.test"],
    ["a name that only looks local", "http://localhost.example.test"],
    ["https on this machine", "https://localhost:3000"],
    ["an address that cannot be read", "localhost:3000/"],
    ["an empty address", ""],
    ["no address", undefined],
  ])("is Secure in production with %s", (_name, APP_URL) => {
    serverWith({ APP_URL });
    expect(sessionCookie(TOKEN)).toBe(PREFIXED);
  });

  it("is always Secure on Vercel, whatever APP_URL says", () => {
    for (const VERCEL_ENV of ["production", "preview", "development"]) {
      serverWith({ VERCEL_ENV, APP_URL: "http://localhost:3000" });
      expect(sessionCookie(TOKEN)).toBe(PREFIXED);
    }
  });

  it("is taken away on sign out, under both names", () => {
    expect(clearedSessionCookies()).toEqual([
      "__Host-courses_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure",
      "courses_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure",
    ]);
    serverWith({ APP_URL: "http://localhost:3000" });
    expect(clearedSessionCookies()).toEqual([
      "courses_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax",
    ]);
    expect(clearedPreviousCookie()).toEqual([]);
  });

  it("is read under its previous name only without the new one (ticket #254)", () => {
    const read = (cookie: string) =>
      readSessionToken(at("https://courses.example/", cookie));
    expect(read(`courses_session=${TOKEN}`)).toBe(TOKEN);
    expect(read(`__Host-courses_session=${TOKEN}`)).toBe(TOKEN);
    for (const cookie of [
      `courses_session=${OTHER}; __Host-courses_session=${TOKEN}`,
      `__Host-courses_session=${TOKEN}; courses_session=${OTHER}`,
    ]) {
      expect(read(cookie)).toBe(TOKEN);
    }
    expect(
      read(`__Host-courses_session=broken; courses_session=${OTHER}`),
    ).toBeNull();
  });

  it("is read among the others, and only when it looks like a token", () => {
    const request = at(
      "https://courses.example/",
      `theme=dark; courses_session=${TOKEN}; other=1`,
    );
    expect(readCookie(request, "theme")).toBe("dark");
    expect(readSessionToken(request)).toBe(TOKEN);
    expect(
      readSessionToken(
        at("https://courses.example/", "courses_session=1' or 1=1"),
      ),
    ).toBeNull();
    expect(readSessionToken(at("https://courses.example/"))).toBeNull();
  });
});

describe("sessionEnd", () => {
  const end = (signedInAt: string, now: string) =>
    sessionEnd(new Date(signedInAt), new Date(now)).toISOString();

  it("is 90 days after the last use", () => {
    expect(end("2026-01-10T08:00:00.000Z", "2026-01-10T08:00:00.000Z")).toBe(
      "2026-04-10T08:00:00.000Z",
    );
  });

  it("is never past six calendar months after the sign-in", () => {
    for (const now of ["2026-06-01T08:00:00.000Z", "2027-01-01T08:00:00.000Z"])
      expect(end("2026-01-10T08:00:00.000Z", now)).toBe(
        "2026-07-10T08:00:00.000Z",
      );
  });

  it("is the last day of a month too short", () => {
    expect(end("2026-08-31T08:00:00.000Z", "2027-02-01T08:00:00.000Z")).toBe(
      "2027-02-28T08:00:00.000Z",
    );
  });
});
