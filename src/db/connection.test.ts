import { describe, expect, it } from "vitest";

import {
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

  it("fails when no URL is given", () => {
    expect(() => requireDirectDatabaseUrl({})).toThrow(
      "DATABASE_URL is not set",
    );
  });
});
