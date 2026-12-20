// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import {
  clearedSessionCookie,
  readCookie,
  readSessionToken,
  sessionCookie,
} from "./cookies";

const TOKEN = "b".repeat(43);
const at = (url: string, cookie?: string) =>
  new Request(url, cookie ? { headers: { cookie } } : {});

describe("session cookie", () => {
  it("is HttpOnly, SameSite=Lax, Secure, for 90 days", () => {
    expect(sessionCookie(at("https://courses.example/"), TOKEN)).toBe(
      `courses_session=${TOKEN}; Path=/; Max-Age=7776000; HttpOnly; SameSite=Lax; Secure`,
    );
  });

  it("is not Secure on plain HTTP on this machine only", () => {
    expect(sessionCookie(at("http://localhost:3000/"), TOKEN)).not.toContain(
      "Secure",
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

  it("is taken away on sign out", () => {
    expect(clearedSessionCookie(at("https://courses.example/"))).toBe(
      "courses_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure",
    );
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
