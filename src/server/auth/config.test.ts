// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  AuthConfigError,
  findMemberByEmail,
  memberId,
  readAuthConfig,
} from "./config";

const SECRET = "s".repeat(32);
const MEMBERS = {
  AUTH_MEMBER_1_EMAIL: " Camille@Example.test ",
  AUTH_MEMBER_1_NAME: "Camille",
  AUTH_MEMBER_2_EMAIL: "alex@example.test",
  AUTH_MEMBER_2_NAME: "Alex",
};
const PRODUCTION = {
  NODE_ENV: "production",
  ...MEMBERS,
  AUTH_SECRET: SECRET,
  APP_URL: "https://courses.example/ignored/path",
  RESEND_API_KEY: "re_fake",
  AUTH_MAIL_FROM: "Menus <connexion@courses.example>",
};

const problemsOf = (env: Record<string, string | undefined>) => {
  try {
    readAuthConfig(env);
    return [];
  } catch (error) {
    if (!(error instanceof AuthConfigError)) throw error;
    return error.problems;
  }
};

describe("readAuthConfig", () => {
  it("reads the two members, normalised, with an identifier per slot", () => {
    const config = readAuthConfig(PRODUCTION);

    expect(config.members).toEqual([
      {
        id: memberId("1"),
        email: "camille@example.test",
        displayName: "Camille",
      },
      { id: memberId("2"), email: "alex@example.test", displayName: "Alex" },
    ]);
    expect(config.appUrl).toBe("https://courses.example");
    expect(config.transport).toEqual({
      kind: "resend",
      apiKey: "re_fake",
      from: PRODUCTION.AUTH_MAIL_FROM,
    });
    expect(findMemberByEmail(config, "ALEX@example.test ")?.displayName).toBe(
      "Alex",
    );
    expect(findMemberByEmail(config, "intrus@example.test")).toBeUndefined();
  });

  it("refuses an incomplete production configuration, naming what is missing and no value", () => {
    const problems = problemsOf({ NODE_ENV: "production" });

    expect(problems).toEqual([
      "no member: set AUTH_MEMBER_1_EMAIL and AUTH_MEMBER_1_NAME",
      "AUTH_SECRET is missing",
      "RESEND_API_KEY is missing",
      "AUTH_MAIL_FROM is missing",
      "APP_URL is missing",
    ]);
  });

  it("refuses a short secret, a member without a name, twice the same address", () => {
    expect(
      problemsOf({
        ...PRODUCTION,
        AUTH_SECRET: "short",
        AUTH_MEMBER_2_NAME: "",
      }),
    ).toEqual([
      "AUTH_MEMBER_2_NAME is missing",
      "AUTH_SECRET must hold at least 32 characters",
    ]);
    expect(
      problemsOf({
        ...PRODUCTION,
        AUTH_MEMBER_2_EMAIL: "camille@example.TEST",
      }),
    ).toEqual(["the two members have the same address"]);
  });

  it("keeps emails on the server outside production, and in production on this machine only", () => {
    expect(
      readAuthConfig({ NODE_ENV: "development", ...MEMBERS }),
    ).toMatchObject({
      transport: { kind: "capture", outbox: ".mail-outbox" },
      appUrl: null,
    });
    const refused = [
      "AUTH_MAIL_TRANSPORT=capture is refused in production, but for an APP_URL on this machine",
    ];
    expect(
      problemsOf({ ...PRODUCTION, AUTH_MAIL_TRANSPORT: "capture" }),
    ).toEqual(refused);
    expect(
      problemsOf({
        ...PRODUCTION,
        AUTH_MAIL_TRANSPORT: "capture",
        APP_URL: "http://localhost:3000",
        VERCEL_ENV: "preview",
      }),
    ).toEqual(refused);
    // The end-to-end tests: a production build, on this machine.
    expect(
      readAuthConfig({
        ...PRODUCTION,
        AUTH_MAIL_TRANSPORT: "capture",
        APP_URL: "http://localhost:3000",
      }),
    ).toMatchObject({
      transport: { kind: "capture" },
      appUrl: "http://localhost:3000",
    });
  });

  it("builds the link of a production build on APP_URL, never on the request", () => {
    expect(
      problemsOf({
        ...PRODUCTION,
        APP_URL: undefined,
        AUTH_MAIL_TRANSPORT: "capture",
      }),
    ).toContain("APP_URL is missing");
  });

  it("requires https for the link of a real email", () => {
    expect(
      problemsOf({ ...PRODUCTION, APP_URL: "http://courses.example" }),
    ).toEqual(["APP_URL must use https"]);
  });
});
