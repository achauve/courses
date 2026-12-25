import { describe, expect, it } from "vitest";

import { emailSchema, verifyRequestSchema } from "./protocol";

const LONG = 300_000;
const CHALLENGE = "44444444-4444-4444-8444-444444444444";
const TOKEN = "t".repeat(43);

/** The best of a few runs: a busy machine slows one, not all. */
function fastest(run: () => void): number {
  let best = Infinity;
  for (let turn = 0; turn < 5; turn += 1) {
    const start = performance.now();
    run();
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

/** The rule of an address, said without a pattern. */
function isAddress(value: string): boolean {
  const parts = value.trim().split("@");
  if (value.trim().length > 254 || parts.length !== 2) return false;
  const [local, domain] = parts as [string, string];
  return (
    !/\s/.test(local + domain) &&
    local !== "" &&
    domain.slice(1, -1).includes(".")
  );
}

describe("emailSchema", () => {
  it.each([
    "a@b.c",
    "camille.martin+menus@mail.example.test",
    "  camille@example.test\n",
    "é@exämple.test",
    "a@..b",
    "a@b..c",
    "a@b.c.",
    "a@...",
    `${"a".repeat(241)}@example.test`,
    `${" ".repeat(500)}camille@example.test`,
  ])("accepts %j", (address) => {
    expect(emailSchema.parse(address)).toBe(address.trim());
  });

  it.each([
    "",
    "camille",
    "@example.test",
    "camille@",
    "camille@example",
    "camille@.test",
    "camille@example.",
    "camille@..",
    "camille@home@example.test",
    "camille martin@example.test",
    "camille@example .test",
    `${"a".repeat(242)}@example.test`,
  ])("refuses %j", (address) => {
    expect(emailSchema.safeParse(address).success).toBe(false);
  });

  it("follows the rule for every short text made of its special characters", () => {
    const wrong: string[] = [];
    let texts = [""];
    for (let length = 1; length <= 7; length += 1) {
      texts = texts.flatMap((text) =>
        ["a", ".", "@", " "].map((next) => text + next),
      );
      for (const text of texts) {
        if (emailSchema.safeParse(text).success !== isAddress(text)) {
          wrong.push(text);
        }
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe("a text far too long", () => {
  const texts = [
    "a".repeat(LONG),
    `a@${"a".repeat(LONG)}`,
    `a@${".".repeat(LONG)}@`,
    `a@${"a.".repeat(LONG / 2)}@`,
    `a${" ".repeat(LONG)}a`,
  ];

  it("is refused as an address on its length alone, in a few milliseconds", () => {
    for (const text of texts) {
      expect(
        emailSchema.safeParse(text).error?.issues.map(({ code }) => code),
      ).toEqual(["too_big"]);
      expect(fastest(() => emailSchema.safeParse(text))).toBeLessThan(10);
    }
  });

  it("is refused as a code, a challenge or a token, in a few milliseconds", () => {
    for (const text of [...texts, "1".repeat(LONG)]) {
      for (const body of [
        { challengeId: CHALLENGE, code: text },
        { challengeId: text, code: "482913" },
        { token: text },
      ]) {
        expect(verifyRequestSchema.safeParse(body).success).toBe(false);
        expect(fastest(() => verifyRequestSchema.safeParse(body))).toBeLessThan(
          10,
        );
      }
    }
  });
});

describe("verifyRequestSchema", () => {
  it.each([
    { challengeId: CHALLENGE, code: "482913" },
    { token: TOKEN },
    { token: `${"aZ09_-".repeat(7)}a` },
  ])("accepts %j", (body) => {
    expect(verifyRequestSchema.parse(body)).toEqual(body);
  });

  it.each([
    { challengeId: CHALLENGE, code: "48291" },
    { challengeId: CHALLENGE, code: "4829133" },
    { challengeId: CHALLENGE, code: "48291a" },
    { challengeId: CHALLENGE, code: "48291\n" },
    { challengeId: "x".repeat(36), code: "482913" },
    { challengeId: `${CHALLENGE}4`, code: "482913" },
    { token: TOKEN.slice(1) },
    { token: `${TOKEN}t` },
    { token: `${TOKEN.slice(1)}!` },
  ])("refuses %j", (body) => {
    expect(verifyRequestSchema.safeParse(body).success).toBe(false);
  });
});
