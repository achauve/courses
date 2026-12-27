// @vitest-environment node
import { describe, expect, it } from "vitest";

import { deterministicId } from "@/lib/model/ids";
import { idSchema } from "@/lib/model/schema";

import {
  AuthConfigError,
  findMemberByEmail,
  memberId,
  objectKeysOf,
  readAdmin,
  readAuthConfig,
  readMembersOnly,
} from "./config";
import { keyedHash } from "./tokens";

const SECRET = "s".repeat(32);
const MEMBERS = {
  AUTH_MEMBERS:
    '{ " Camille@Example.test ": "Camille", "alex@example.test": "Alex" }',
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

/** The members a value of AUTH_MEMBERS gives, or its problems. */
const membersOf = (members: string) =>
  problemsOf({ ...PRODUCTION, AUTH_MEMBERS: members });

describe("readAuthConfig", () => {
  it("reads the members, normalised, with the identifier of their address", () => {
    const config = readAuthConfig(PRODUCTION);

    expect(config.members).toEqual([
      {
        id: memberId("camille@example.test", SECRET),
        email: "camille@example.test",
        displayName: "Camille",
      },
      {
        id: memberId("alex@example.test", SECRET),
        email: "alex@example.test",
        displayName: "Alex",
      },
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
      "AUTH_SECRET is missing",
      "AUTH_MEMBERS is missing",
      "RESEND_API_KEY is missing",
      "AUTH_MAIL_FROM is missing",
      "APP_URL is missing",
    ]);
  });

  it("refuses a short secret", () => {
    expect(problemsOf({ ...PRODUCTION, AUTH_SECRET: "short" })).toEqual([
      "AUTH_SECRET must hold at least 32 characters",
    ]);
  });

  describe("the members of the family, in AUTH_MEMBERS (ticket #135)", () => {
    const FAMILY = {
      ...PRODUCTION,
      AUTH_MEMBERS: JSON.stringify({
        "camille@example.test": "Camille",
        "alex@example.test": "Alex",
        "sam@example.test": "Sam",
        "noa@example.test": " Noa ",
      }),
    };

    it("gives each address its own account, whatever its place in the table", () => {
      const members = readAuthConfig(FAMILY).members;

      expect(members.map((member) => member.displayName)).toEqual([
        "Camille",
        "Alex",
        "Sam",
        "Noa",
      ]);
      expect(new Set(members.map((member) => member.id)).size).toBe(4);
      const reordered = readAuthConfig({
        ...FAMILY,
        AUTH_MEMBERS: JSON.stringify({
          "noa@example.test": "Noa",
          "SAM@example.test": "Sam",
          "alex@example.test": "Alex",
          "camille@example.test": "Camille",
        }),
      }).members;
      expect(
        Object.fromEntries(
          reordered.map((member) => [member.email, member.id]),
        ),
      ).toEqual(
        Object.fromEntries(members.map((member) => [member.email, member.id])),
      );
    });

    it("keys the account of an address with the secret, as a UUID, apart from the hashes of the challenges", () => {
      const id = memberId("sam@example.test", SECRET);

      expect(idSchema.safeParse(id).success).toBe(true);
      expect(id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      // Another secret, another account for everyone.
      expect(memberId("sam@example.test", "t".repeat(32))).not.toBe(id);
      // Never the unkeyed hash of the address, nor the hash of the address
      // that the challenges keep (#114).
      expect(id).not.toBe(
        deterministicId("member-address", "sam@example.test"),
      );
      expect(keyedHash(SECRET, "address", "sam@example.test")).not.toContain(
        id.replaceAll("-", "").slice(0, 12),
      );
    });

    it("keeps the account of an address from one version to the next", () => {
      // Changing how it is computed would give everyone a new account.
      expect(memberId("sam@example.test", SECRET)).toBe(
        "bd0134c8-c898-877e-9d81-f8cd54a723fc",
      );
    });

    it("gives the guard and the routes the same accounts with the secret drawn in development", () => {
      const env = {
        NODE_ENV: "development",
        AUTH_MEMBERS: FAMILY.AUTH_MEMBERS,
      };
      expect(readMembersOnly(env)).toEqual(readAuthConfig(env).members);
    });

    it("refuses the guard a missing or short secret in production: nothing opens, nothing locks", () => {
      for (const secret of [undefined, "", "short"]) {
        expect(() =>
          readMembersOnly({ ...FAMILY, AUTH_SECRET: secret }),
        ).toThrow(AuthConfigError);
      }
    });

    it("computes the account of an address from the address alone, normalised", () => {
      expect(memberId(" Sam@Example.TEST ", SECRET)).toBe(
        memberId("sam@example.test", SECRET),
      );
      expect(memberId("sam@example.test", SECRET)).not.toBe(
        memberId("noa@example.test", SECRET),
      );
    });

    it("the guard reads the same members as the routes", () => {
      expect(readMembersOnly(FAMILY)).toEqual(readAuthConfig(FAMILY).members);
    });

    it("the guard keeps the other members past a wrong entry, and throws when none is left rather than refuse them all", () => {
      expect(
        readMembersOnly({
          ...FAMILY,
          AUTH_MEMBERS:
            '{"camille@example.test":"Camille","sam-at-example.test":"Sam"}',
        }).map((member) => member.displayName),
      ).toEqual(["Camille"]);
      for (const value of [
        undefined,
        "{",
        "[]",
        '{"sam-at-example.test":"Sam"}',
      ]) {
        expect(() =>
          readMembersOnly({ ...FAMILY, AUTH_MEMBERS: value }),
        ).toThrow(AuthConfigError);
      }
    });

    it("refuses a value that is not a table, naming no value and quoting no text", () => {
      expect(membersOf("")).toEqual(["AUTH_MEMBERS is missing"]);
      expect(membersOf("   ")).toEqual(["AUTH_MEMBERS is missing"]);
      expect(membersOf("{ 'camille@example.test': 'Camille' }")).toEqual([
        "AUTH_MEMBERS is not valid JSON",
      ]);
      for (const value of [
        '["camille@example.test"]',
        '"Camille"',
        "null",
        "3",
      ]) {
        expect(membersOf(value)).toEqual([
          'AUTH_MEMBERS must be a JSON object: { "address": "first name" }',
        ]);
      }
      expect(membersOf("{}")).toEqual(["AUTH_MEMBERS holds no member"]);
    });

    it("refuses a wrong entry by its position, never by its address", () => {
      const problems = membersOf(
        JSON.stringify({
          "camille@example.test": "Camille",
          "sam-at-example.test": "Sam",
          "noa@example.test": " ",
          "lou@example.test": "L".repeat(61),
          "eli@example.test": { name: "Eli" },
          "ALEX@example.test ": "Alex",
          "alex@example.test": "Alex",
        }),
      );

      expect(problems).toEqual([
        "AUTH_MEMBERS, entry 2: not an email address",
        "AUTH_MEMBERS, entry 3: the first name is empty",
        "AUTH_MEMBERS, entry 4: the first name is longer than 60 characters",
        "AUTH_MEMBERS, entry 5: the first name is not a text",
        "AUTH_MEMBERS, entries 6 and 7: same address",
      ]);
      expect(problems.join(" ")).not.toMatch(/example|Camille|Sam|Alex/);
    });

    it("refuses an address written twice, which JSON.parse would silently drop", () => {
      expect(
        membersOf(
          '{"camille@example.test":"Camille","alex@example.test":"Alex","camille@example.test":"Sam"}',
        ),
      ).toEqual(["AUTH_MEMBERS, entries 1 and 3: same address"]);
    });

    it("accepts fifty members, not more", () => {
      const table = (count: number) =>
        JSON.stringify(
          Object.fromEntries(
            Array.from({ length: count }, (_, index) => [
              `membre${index}@example.test`,
              `Membre ${index}`,
            ]),
          ),
        );
      expect(membersOf(table(50))).toEqual([]);
      expect(membersOf(table(51))).toEqual([
        "AUTH_MEMBERS holds more than 50 members",
      ]);
    });

    it("no longer reads the members by number, and says so when AUTH_MEMBERS is missing", () => {
      expect(
        problemsOf({
          ...PRODUCTION,
          AUTH_MEMBERS: undefined,
          AUTH_MEMBER_1_EMAIL: "camille@example.test",
          AUTH_MEMBER_1_NAME: "Camille",
        }),
      ).toEqual([
        "AUTH_MEMBERS is missing (the AUTH_MEMBER_<n>_EMAIL and _NAME variables are no longer read)",
      ]);
      expect(
        readAuthConfig({
          ...PRODUCTION,
          AUTH_MEMBER_3_EMAIL: "sam@example.test",
          AUTH_MEMBER_3_NAME: "Sam",
        }).members.map((member) => member.displayName),
      ).toEqual(["Camille", "Alex"]);
    });
  });

  describe("the administrator, in AUTH_ADMIN (ticket #255)", () => {
    const { members } = readAuthConfig(PRODUCTION);

    it("is the member of that first name, or nobody without the variable", () => {
      const adminOf = (value?: string) =>
        readAuthConfig({ ...PRODUCTION, AUTH_ADMIN: value }).admin;
      expect(adminOf(" Alex ")).toEqual(members[1]);
      expect(adminOf()).toBeNull();
      expect(adminOf("  ")).toBeNull();
    });

    it("is found however the accents are encoded", () => {
      const zoe = { ...members[0]!, displayName: "Zoé" };
      expect(
        readAdmin({ AUTH_ADMIN: "Zoé".normalize("NFD") }, [zoe]).admin,
      ).toEqual(zoe);
    });

    it("is nobody when no member, or several, have the name: said without it, and sign-in goes on", () => {
      const twins = [members[0]!, { ...members[1]!, displayName: "Camille" }];
      expect(readAdmin({ AUTH_ADMIN: "Sam" }, members)).toEqual({
        admin: null,
        problem: "AUTH_ADMIN is not the first name of a member of AUTH_MEMBERS",
      });
      expect(readAdmin({ AUTH_ADMIN: "Camille" }, twins)).toEqual({
        admin: null,
        problem:
          "AUTH_ADMIN is the first name of several members of AUTH_MEMBERS",
      });
      expect(
        readAuthConfig({ ...PRODUCTION, AUTH_ADMIN: "Sam" }).admin,
      ).toBeNull();
    });
  });

  describe("objectKeysOf", () => {
    it("lists the keys of the first level as written, escapes and nesting included", () => {
      expect(
        objectKeysOf(
          '{ "a@b.c" : "x", "d\\"e@f.g": { "h": "i" }, "j": ["k", "l:"], "a@b.c": "m" }',
        ),
      ).toEqual(["a@b.c", 'd"e@f.g', "j", "a@b.c"]);
    });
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
