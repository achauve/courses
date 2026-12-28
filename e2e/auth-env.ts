/**
 * Sign-in as the end-to-end tests run it: four fake members in AUTH_MEMBERS, an email
 * transport that writes to a local folder instead of sending anything.
 */
import { randomBytes } from "node:crypto";

export const E2E_OUTBOX = ".mail-outbox/e2e";

/** One member per browser project: the two never ask for the same address. */
export const E2E_MEMBERS = {
  chromium: { email: "camille@example.test", displayName: "Camille" },
  "mobile-safari": { email: "alex@example.test", displayName: "Alex" },
} as const;

export type E2EBrowser = keyof typeof E2E_MEMBERS;

/**
 * A third and a fourth member, one per browser (ticket #135): the family of
 * the household, not only its first two.
 */
export const E2E_FAMILY_MEMBERS = {
  chromium: { email: "sam@example.test", displayName: "Sam" },
  "mobile-safari": { email: "noa@example.test", displayName: "Noa" },
} as const satisfies Record<E2EBrowser, unknown>;

/**
 * The browser of a project: each browser has three (see
 * playwright.config.ts), named after it.
 */
export function browserOf(projectName: string): E2EBrowser {
  const browser = projectName.replace(/-(device|sign-in)$/, "");
  if (!(browser in E2E_MEMBERS)) throw new Error(`No browser ${projectName}`);
  return browser as E2EBrowser;
}

/**
 * The state of a device signed in, saved by e2e/device.setup.ts: the account
 * in the local database (IndexedDB), and nothing else.
 */
export const signedInDevice = (browser: E2EBrowser) =>
  `e2e/.auth/${browser}.json`;

/** The tests that sign in for real: one at a time per browser. */
export const SIGN_IN_SPECS = /\/(auth|lock|two-devices)\.spec\.ts$/;

/**
 * A secret drawn for this run only. Drawn once, by the process that reads
 * the configuration first, and inherited by the workers it starts: the tests
 * compute the accounts (`memberId`) with the key the server holds.
 */
process.env.E2E_AUTH_SECRET ??= randomBytes(32).toString("base64url");
export const E2E_SECRET = process.env.E2E_AUTH_SECRET;

export const E2E_ENV: Record<string, string> = {
  AUTH_MEMBERS: JSON.stringify(
    Object.fromEntries(
      [
        E2E_MEMBERS.chromium,
        E2E_MEMBERS["mobile-safari"],
        E2E_FAMILY_MEMBERS.chromium,
        E2E_FAMILY_MEMBERS["mobile-safari"],
      ].map((member) => [member.email, member.displayName]),
    ),
  ),
  AUTH_SECRET: E2E_SECRET,
  AUTH_MAIL_TRANSPORT: "capture",
  AUTH_MAIL_OUTBOX: E2E_OUTBOX,
};
