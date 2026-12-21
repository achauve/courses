import { describe, expect, it } from "vitest";

import { checkProductionEnvironment } from "./production-env";

// Fake values only: example.test is reserved and never resolves.
const SECRET = "fake-secret-fake-secret-fake-secret-0123456789";
const POOLED =
  "postgres://app:fake-password@ep-fake-123456-pooler.eu-central-1.example.test/courses?sslmode=require";
const DIRECT =
  "postgres://app:fake-password@ep-fake-123456.eu-central-1.example.test/courses?sslmode=require";

const complete = {
  VERCEL_ENV: "production",
  AUTH_MEMBER_1_EMAIL: "camille@example.test",
  AUTH_MEMBER_1_NAME: "Camille",
  AUTH_MEMBER_2_EMAIL: "alex@example.test",
  AUTH_MEMBER_2_NAME: "Alex",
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

  it("fails without any member", () => {
    const env: Record<string, string> = { ...complete };
    for (const name of Object.keys(env)) {
      if (name.startsWith("AUTH_MEMBER_")) delete env[name];
    }
    expect(checkProductionEnvironment(env).problems).toHaveLength(1);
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
      DATABASE_URL: DIRECT,
    });
    expect(check.problems).toEqual([]);
    expect(check.warnings).toHaveLength(1);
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
      AUTH_MEMBER_1_EMAIL: "not an address",
    });
    expect(check.problems.length).toBeGreaterThan(3);
    const text = [...check.problems, ...check.warnings].join("\n");
    for (const value of [
      "short",
      "fake-password",
      "courses.example.test",
      "not an address",
      "ep-fake-123456",
    ]) {
      expect(text).not.toContain(value);
    }
  });
});
