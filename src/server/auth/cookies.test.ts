// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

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

describe("session cookie", () => {
  it("is held to this host, HttpOnly, SameSite=Lax, Secure, for 90 days", () => {
    expect(sessionCookie(at("https://courses.example/"), TOKEN)).toBe(
      `__Host-courses_session=${TOKEN}; Path=/; Max-Age=7776000; HttpOnly; SameSite=Lax; Secure`,
    );
  });

  it("is not Secure, nor prefixed, on plain HTTP on this machine only", () => {
    expect(sessionCookie(at("http://localhost:3000/"), TOKEN)).toBe(
      `courses_session=${TOKEN}; Path=/; Max-Age=7776000; HttpOnly; SameSite=Lax`,
    );
    expect(sessionCookie(at("http://courses.example/"), TOKEN)).toContain(
      "Secure",
    );
  });

  it("is always Secure on a hosting platform, whatever host a proxy forwards", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    expect(sessionCookie(at("http://localhost:3000/"), TOKEN)).toContain(
      "Secure",
    );
    vi.unstubAllEnvs();
  });

  it("is taken away on sign out, under both names", () => {
    expect(clearedSessionCookies(at("https://courses.example/"))).toEqual([
      "__Host-courses_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure",
      "courses_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure",
    ]);
    const local = at("http://localhost:3000/");
    expect(clearedSessionCookies(local)).toEqual([
      "courses_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax",
    ]);
    expect(clearedPreviousCookie(local)).toEqual([]);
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
