import { describe, expect, it } from "vitest";

import {
  DatabaseUrlError,
  isPooledUrl,
  requireDatabaseUrl,
  requireDirectDatabaseUrl,
} from "./connection";

// Fake values only: example.test is reserved and never resolves.
const POOLED =
  "postgres://app:fake-password@ep-fake-123456-pooler.eu-central-1.example.test/courses?sslmode=require";
const DIRECT =
  "postgres://app:fake-password@ep-fake-123456.eu-central-1.example.test/courses?sslmode=require";
const LOCAL = "postgres://postgres@localhost:5432/courses";

describe("isPooledUrl", () => {
  it("recognises the -pooler suffix of the first label of the host", () => {
    expect(isPooledUrl(POOLED)).toBe(true);
    expect(isPooledUrl(DIRECT)).toBe(false);
    expect(isPooledUrl(LOCAL)).toBe(false);
  });

  it("looks at the host only", () => {
    expect(isPooledUrl("postgres://user-pooler:pw@localhost/db-pooler")).toBe(
      false,
    );
    expect(isPooledUrl("not a url")).toBe(false);
  });
});

describe("requireDatabaseUrl", () => {
  it("returns DATABASE_URL, and fails without it", () => {
    expect(requireDatabaseUrl({ DATABASE_URL: LOCAL })).toBe(LOCAL);
    expect(() => requireDatabaseUrl({})).toThrow("DATABASE_URL is not set");
    expect(() => requireDatabaseUrl({ DATABASE_URL: "" })).toThrow(
      "DATABASE_URL is not set",
    );
  });
});

describe("requireDirectDatabaseUrl", () => {
  it("prefers DATABASE_URL_UNPOOLED", () => {
    expect(
      requireDirectDatabaseUrl({
        DATABASE_URL: POOLED,
        DATABASE_URL_UNPOOLED: DIRECT,
      }),
    ).toBe(DIRECT);
  });

  it("falls back to DATABASE_URL where there is no pooler", () => {
    expect(requireDirectDatabaseUrl({ DATABASE_URL: LOCAL })).toBe(LOCAL);
    expect(
      requireDirectDatabaseUrl({
        DATABASE_URL: LOCAL,
        DATABASE_URL_UNPOOLED: "",
      }),
    ).toBe(LOCAL);
  });

  it("refuses a pooled URL, without quoting it", () => {
    for (const env of [
      { DATABASE_URL: POOLED },
      { DATABASE_URL: DIRECT, DATABASE_URL_UNPOOLED: POOLED },
    ]) {
      let message = "";
      try {
        requireDirectDatabaseUrl(env);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toContain("pooled endpoint");
      expect(message).not.toContain("fake-password");
      expect(message).not.toContain("ep-fake-123456");
    }
  });

  it.each([
    LOCAL,
    "postgres://courses:fake-password@127.0.0.1:5432/courses",
    "postgresql://postgres@[::1]:5432/courses",
    "postgres://postgres@LOCALHOST/courses",
    "postgres:///courses",
    "postgres://postgres@/courses",
    "postgres:///courses?host=/tmp",
    "postgres://postgres@%2Ftmp/courses",
    "/tmp courses",
  ])("takes a database on this machine without encryption: %s", (url) => {
    expect(requireDirectDatabaseUrl({ DATABASE_URL: url })).toBe(url);
  });

  it.each(["sslmode=require", "sslmode=verify-full", "sslmode=verify-ca"])(
    "takes any other database with %s",
    (query) => {
      const url = DIRECT.replace("sslmode=require", query);
      expect(requireDirectDatabaseUrl({ DATABASE_URL: url })).toBe(url);
    },
  );

  it.each([
    ["no mode", "postgres://app:fake-password@db.example.test/courses"],
    ["disable", DIRECT.replace("require", "disable")],
    ["no-verify", DIRECT.replace("require", "no-verify")],
    ["two modes", `${DIRECT}&sslmode=disable`],
    ["the mode of libpq", `${DIRECT}&uselibpqcompat=true`],
    ["a service name", "postgres://app:fake-password@db:5432/courses"],
    [
      "a host given as a parameter",
      "postgres://app:fake-password@localhost/courses?host=db.example.test",
    ],
    ["something that is not an address", "fake-password"],
  ])(
    "refuses any other database without a checked encryption (%s), naming the variable only",
    (_name, url) => {
      for (const [name, env] of [
        ["DATABASE_URL", { DATABASE_URL: url }],
        [
          "DATABASE_URL_UNPOOLED",
          { DATABASE_URL: LOCAL, DATABASE_URL_UNPOOLED: url },
        ],
      ] as const) {
        let refusal: unknown;
        try {
          requireDirectDatabaseUrl(env);
        } catch (error) {
          refusal = error;
        }
        expect(refusal).toBeInstanceOf(DatabaseUrlError);
        // The whole message: no value of the address is in it.
        expect((refusal as Error).message).toBe(
          `${name} does not ask for an encrypted and checked connection: it must hold sslmode=require (as Neon gives it) or sslmode=verify-full.`,
        );
      }
    },
  );

  it("looks at PGHOST for an address without a host, as pg does", () => {
    for (const url of ["postgres:///courses", "postgres://app@/courses"]) {
      expect(() =>
        requireDirectDatabaseUrl({
          DATABASE_URL: url,
          PGHOST: "db.example.test",
        }),
      ).toThrow(DatabaseUrlError);
    }
    // An address that has one does not depend on it.
    expect(
      requireDirectDatabaseUrl({
        DATABASE_URL: LOCAL,
        PGHOST: "db.example.test",
      }),
    ).toBe(LOCAL);
  });

  it("fails when no URL is given", () => {
    expect(() => requireDirectDatabaseUrl({})).toThrow(
      "DATABASE_URL is not set",
    );
  });
});
