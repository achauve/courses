import { describe, expect, it } from "vitest";

import { checkProductionEnvironment } from "./production-env";

// Fake values only: example.test is reserved and never resolves.
const SECRET = "fake-secret-fake-secret-fake-secret-0123456789";
const POOLED =
  "postgres://runtime:fake-password@ep-fake-123456-pooler.eu-central-1.example.test/courses?sslmode=require";
const DIRECT =
  "postgres://owner:fake-password@ep-fake-123456.eu-central-1.example.test/courses?sslmode=require";

const complete = {
  VERCEL_ENV: "production",
  AUTH_MEMBERS: '{"camille@example.test":"Camille","alex@example.test":"Alex"}',
  AUTH_SECRET: SECRET,
  AUTH_MAIL_TRANSPORT: "resend",
  RESEND_API_KEY: "re_fake_key",
  AUTH_MAIL_FROM: "Menus <connexion@example.test>",
  APP_URL: "https://courses.example.test",
  DATABASE_URL: POOLED,
  DATABASE_URL_UNPOOLED: DIRECT,
};

describe("checkProductionEnvironment", () => {
  it("accepts a complete production environment", () => {
    expect(checkProductionEnvironment(complete)).toEqual({
      problems: [],
      warnings: [],
    });
  });

  it("warns, without failing, when both addresses use the same database user", () => {
    const check = checkProductionEnvironment({
      ...complete,
      DATABASE_URL: POOLED.replace("runtime:", "owner:"),
    });

    expect(check.problems).toEqual([]);
    expect(check.warnings).toEqual([
      expect.stringContaining("use the same database user"),
    ]);
    // Never the user name, nor the password.
    expect(check.warnings.join("\n")).not.toContain("fake-password");
    expect(check.warnings.join("\n")).not.toContain("owner");
  });

  it("does not warn about the user when an address has none or cannot be read", () => {
    const noUser = POOLED.replace("runtime:fake-password@", "");
    expect(
      checkProductionEnvironment({
        ...complete,
        DATABASE_URL: noUser,
        DATABASE_URL_UNPOOLED: DIRECT.replace("owner:fake-password@", ""),
      }).warnings,
    ).toEqual([]);
  });

  it("applies the rules of production whatever NODE_ENV is", () => {
    for (const NODE_ENV of [undefined, "development", "test"]) {
      expect(
        checkProductionEnvironment({ ...complete, NODE_ENV }).problems,
      ).toEqual([]);
    }
    // Capturing emails on disk would never arrive: refused as in production.
    expect(
      checkProductionEnvironment({
        ...complete,
        AUTH_MAIL_TRANSPORT: "capture",
        NODE_ENV: "development",
      }).problems,
    ).toHaveLength(1);
  });

  it.each([
    ["AUTH_SECRET", "AUTH_SECRET is missing"],
    ["APP_URL", "APP_URL is missing"],
    ["RESEND_API_KEY", "RESEND_API_KEY is missing"],
    ["AUTH_MAIL_FROM", "AUTH_MAIL_FROM is missing"],
    ["DATABASE_URL", "DATABASE_URL is missing"],
    ["DATABASE_URL_UNPOOLED", "DATABASE_URL_UNPOOLED is missing"],
  ])("fails without %s", (name, problem) => {
    const env: Record<string, string> = { ...complete };
    delete env[name];
    expect(checkProductionEnvironment(env).problems).toContain(problem);
  });

  it("fails without AUTH_MEMBERS, and says that the members by number are no longer read", () => {
    const env: Record<string, string> = {
      ...complete,
      AUTH_MEMBER_1_EMAIL: "camille@example.test",
      AUTH_MEMBER_1_NAME: "Camille",
    };
    delete env.AUTH_MEMBERS;
    expect(checkProductionEnvironment(env).problems).toEqual([
      "AUTH_MEMBERS is missing (the AUTH_MEMBER_<n>_EMAIL and _NAME variables are no longer read)",
    ]);
  });

  it("names the members by number left beside AUTH_MEMBERS, without failing and without their value", () => {
    const check = checkProductionEnvironment({
      ...complete,
      AUTH_MEMBER_2_NAME: "Alex",
      AUTH_MEMBER_1_EMAIL: "camille@example.test",
      AUTH_MEMBER_1_NAME: "Camille",
      AUTH_MEMBER_2_EMAIL: "alex@example.test",
    });
    expect(check.problems).toEqual([]);
    expect(check.warnings).toEqual([
      "AUTH_MEMBER_1_EMAIL, AUTH_MEMBER_1_NAME, AUTH_MEMBER_2_EMAIL, AUTH_MEMBER_2_NAME: no longer read since AUTH_MEMBERS, can be deleted",
    ]);
  });

  it("accepts an administrator among the members, and refuses any other name without quoting it", () => {
    const problemsWith = (more: Record<string, string>) =>
      checkProductionEnvironment({ ...complete, ...more }).problems;

    expect(problemsWith({ AUTH_ADMIN: "Alex" })).toEqual([]);
    expect(problemsWith({ AUTH_ADMIN: "alex@example.test" })).toEqual([
      "AUTH_ADMIN is not the first name of a member of AUTH_MEMBERS",
    ]);
    expect(
      problemsWith({
        AUTH_ADMIN: "Alex",
        AUTH_MEMBERS: '{"alex@example.test":"Alex","sam@example.test":"Alex"}',
      }),
    ).toEqual([
      "AUTH_ADMIN is the first name of several members of AUTH_MEMBERS",
    ]);
  });

  it.each([
    ["base64", "f7Qm2xV9sLk4Tz0RbYc8NwJ1hGdP6uEoXa3iKvS5rBM="],
    ["hexadecimal", "9f2c61e07ab84d53c6e1f09b27d8a435"],
  ])("accepts a secret drawn at random, in %s", (_name, AUTH_SECRET) => {
    expect(
      checkProductionEnvironment({ ...complete, AUTH_SECRET }).problems,
    ).toEqual([]);
  });

  it.each([
    ["one character", "a".repeat(40)],
    ["few characters", "aabbaccabbacabcaabccbaabcabcacbbacabcabd"],
    ["a piece repeated", "Change-me-9Change-me-9Change-me-9Change-me-9"],
    ["an alphabet", "abcdefghijklmnopqrstuvwxyz0123456789"],
  ])("refuses a long secret made of %s", (_name, AUTH_SECRET) => {
    expect(
      checkProductionEnvironment({ ...complete, AUTH_SECRET }).problems,
    ).toEqual([
      'AUTH_SECRET was not drawn at random: make one with "openssl rand -base64 32"',
    ]);
  });

  it.each([
    "sslmode=require",
    "sslmode=verify-full",
    "channel_binding=require&sslmode=require",
  ])("accepts a database asked with %s", (query) => {
    const check = checkProductionEnvironment({
      ...complete,
      DATABASE_URL: POOLED.replace("sslmode=require", query),
      DATABASE_URL_UNPOOLED: DIRECT.replace("sslmode=require", query),
    });
    expect(check).toEqual({ problems: [], warnings: [] });
  });

  it.each([
    "",
    "sslmode=disable",
    "sslmode=no-verify",
    "sslmode=require&sslmode=disable",
    "uselibpqcompat=true&sslmode=require",
  ])("refuses a database asked with « %s »", (query) => {
    for (const [name, url] of [
      ["DATABASE_URL", POOLED],
      ["DATABASE_URL_UNPOOLED", DIRECT],
    ] as const) {
      const check = checkProductionEnvironment({
        ...complete,
        [name]: url.replace("sslmode=require", query),
      });
      expect(check.problems).toEqual([
        `${name} does not ask for an encrypted and checked connection: it must hold sslmode=require (as Neon gives it) or sslmode=verify-full`,
      ]);
    }
  });

  it("refuses a database on this machine", () => {
    const check = checkProductionEnvironment({
      ...complete,
      DATABASE_URL: "postgres://postgres@localhost:5432/courses",
    });
    expect(check.problems).toEqual([
      "DATABASE_URL points at this machine, not at the database",
    ]);
  });

  it("refuses something that is not a connection string", () => {
    expect(
      checkProductionEnvironment({ ...complete, DATABASE_URL: "not a url" })
        .problems,
    ).toEqual(["DATABASE_URL is not a connection string"]);
    expect(
      checkProductionEnvironment({
        ...complete,
        DATABASE_URL_UNPOOLED: "https://courses.example.test",
      }).problems,
    ).toEqual(["DATABASE_URL_UNPOOLED is not a postgres:// connection string"]);
  });

  it("refuses a pooled URL for the migrations", () => {
    expect(
      checkProductionEnvironment({ ...complete, DATABASE_URL_UNPOOLED: POOLED })
        .problems,
    ).toEqual([
      "DATABASE_URL_UNPOOLED points at the pooled endpoint (host ending in -pooler): migrations need the direct connection string",
    ]);
  });

  it("warns, without failing, when the application uses a direct URL", () => {
    const check = checkProductionEnvironment({
      ...complete,
      DATABASE_URL: DIRECT.replace("owner:", "runtime:"),
    });
    expect(check.problems).toEqual([]);
    expect(check.warnings).toHaveLength(1);
  });

  it("applies the same rules off Vercel, where no pooler is expected", () => {
    const direct = {
      ...complete,
      VERCEL_ENV: undefined,
      DATABASE_URL: DIRECT.replace("owner:", "runtime:"),
    };
    expect(checkProductionEnvironment(direct)).toEqual({
      problems: [],
      warnings: [],
    });
    const wrong = {
      AUTH_SECRET: "a".repeat(40),
      AUTH_ADMIN: "Sam",
      AUTH_MAIL_TRANSPORT: "capture",
      DATABASE_URL: "postgres://app@db.example.test/courses",
      DATABASE_URL_UNPOOLED: POOLED,
    };
    const { problems } = checkProductionEnvironment({ ...complete, ...wrong });
    expect(problems.length).toBeGreaterThan(3);
    expect(
      checkProductionEnvironment({ ...direct, ...wrong }).problems,
    ).toEqual(problems);
  });

  it("warns when the two URLs point at different databases", () => {
    const check = checkProductionEnvironment({
      ...complete,
      DATABASE_URL_UNPOOLED: DIRECT.replace(
        "ep-fake-123456",
        "ep-other-654321",
      ),
    });
    expect(check.problems).toEqual([]);
    expect(check.warnings).toEqual([
      "DATABASE_URL and DATABASE_URL_UNPOOLED point at different databases",
    ]);
  });

  it("never quotes a value", () => {
    const check = checkProductionEnvironment({
      ...complete,
      AUTH_SECRET: "short",
      APP_URL: "http://courses.example.test",
      DATABASE_URL: "postgres://app:fake-password@localhost/courses",
      DATABASE_URL_UNPOOLED: POOLED,
      AUTH_MEMBERS:
        '{"not an address":"Camille","sam@example.test":"Sam","sam@example.test":"Noa"}',
    });
    expect(check.problems.length).toBeGreaterThan(3);
    const text = [...check.problems, ...check.warnings].join("\n");
    for (const value of [
      "short",
      "fake-password",
      "courses.example.test",
      "not an address",
      "Camille",
      "sam@",
      "Noa",
      "ep-fake-123456",
    ]) {
      expect(text).not.toContain(value);
    }
  });
});
