// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  SECURITY_HEADERS,
  bakedSettings,
  headerProblems,
  isUnauthenticated,
  parseArgs,
  sessionCookieProblems,
  shownValues,
} from "./verify-image.mjs";

// scripts/verify-image.mjs builds and starts the image: that part needs
// Docker and is run by hand (docs/self-hosting.md). What it decides from the
// answers is tested here.

const GOOD = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
  "x-frame-options": "DENY",
  "content-security-policy": "frame-ancestors 'none'",
  "content-security-policy-report-only": "default-src 'self'; img-src 'self'",
  "cross-origin-opener-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=()",
  "x-robots-tag": "noindex, nofollow, noarchive",
};

describe("headerProblems", () => {
  it("accepts the headers of the application", () => {
    expect(headerProblems(new Headers(GOOD))).toEqual([]);
  });

  it("names a header that is missing, one that has another value, and the framework's own", () => {
    const headers = new Headers({ ...GOOD, "x-powered-by": "Next.js" });
    headers.delete("x-frame-options");
    headers.set("referrer-policy", "origin");
    expect(headerProblems(headers)).toEqual([
      "referrer-policy",
      "x-frame-options",
      "x-powered-by",
    ]);
  });

  it("looks at every header it lists", () => {
    expect(Object.keys(GOOD).sort()).toEqual(
      SECURITY_HEADERS.map(({ name }) => name).sort(),
    );
  });
});

describe("isUnauthenticated", () => {
  it("wants a 401 that says so", () => {
    expect(isUnauthenticated(401, { error: "unauthenticated" })).toBe(true);
    expect(isUnauthenticated(401, { error: "other" })).toBe(false);
    expect(isUnauthenticated(401, undefined)).toBe(false);
    expect(isUnauthenticated(200, { error: "unauthenticated" })).toBe(false);
  });
});

describe("bakedSettings", () => {
  it("finds the settings of an environment, and only them", () => {
    expect(
      bakedSettings([
        "PATH=/usr/bin",
        "NODE_ENV=production",
        "PORT=3000",
        "DATABASE_URL=postgres://x",
        "AUTH_SECRET=y",
        "NEXT_PUBLIC_SENTRY_DSN=z",
      ]),
    ).toEqual(["DATABASE_URL", "AUTH_SECRET", "NEXT_PUBLIC_SENTRY_DSN"]);
  });
});

describe("parseArgs", () => {
  it("has defaults, and reads the options", () => {
    expect(parseArgs([])).toEqual({
      build: true,
      image: "courses-image-check",
      keep: false,
    });
    expect(parseArgs(["--no-build", "--keep", "--image", "mine"])).toEqual({
      build: false,
      image: "mine",
      keep: true,
    });
  });

  it("refuses what it does not know", () => {
    expect(parseArgs(["--push"])).toEqual({
      error: "Unknown argument: --push",
    });
    expect(parseArgs(["--image"])).toEqual({
      error: "Unknown argument: --image",
    });
  });
});

describe("sessionCookieProblems", () => {
  const GOOD =
    "__Host-courses_session=abc; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure";

  it("accepts the cookie of a production server", () => {
    expect(
      sessionCookieProblems([
        GOOD,
        "courses_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure",
      ]),
    ).toEqual([]);
  });

  it("wants the __Host- name", () => {
    expect(
      sessionCookieProblems([
        "courses_session=abc; Path=/; HttpOnly; SameSite=Lax; Secure",
      ]),
    ).toEqual(["no __Host-courses_session cookie"]);
    expect(sessionCookieProblems([])).toEqual([
      "no __Host-courses_session cookie",
    ]);
  });

  it("names the attribute that is missing", () => {
    expect(sessionCookieProblems([GOOD.replace("; Secure", "")])).toEqual([
      "Secure",
    ]);
    expect(sessionCookieProblems([GOOD.replace("; HttpOnly", "")])).toEqual([
      "HttpOnly",
    ]);
    expect(sessionCookieProblems([GOOD.replace("Path=/;", "")])).toEqual([
      "Path=/",
    ]);
  });
});

describe("shownValues", () => {
  it("gives the values that the text shows", () => {
    expect(
      shownValues("AUTH_SECRET is missing; db at secret-1", [
        "secret-1",
        "secret-2",
      ]),
    ).toEqual(["secret-1"]);
    expect(shownValues("AUTH_SECRET is missing", ["secret-1"])).toEqual([]);
  });
});
