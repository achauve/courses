/**
 * Sign-in as the end-to-end tests run it: two fake members, and an email
 * transport that writes to a local folder instead of sending anything.
 */
export const E2E_OUTBOX = ".mail-outbox/e2e";

/** One member per browser project: the two never ask for the same address. */
export const E2E_MEMBERS = {
  chromium: {
    slot: "1",
    email: "camille@example.test",
    displayName: "Camille",
  },
  "mobile-safari": {
    slot: "2",
    email: "alex@example.test",
    displayName: "Alex",
  },
} as const;

export type E2EBrowser = keyof typeof E2E_MEMBERS;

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
export const SIGN_IN_SPECS = /\/(auth|lock)\.spec\.ts$/;

export const E2E_ENV: Record<string, string> = {
  AUTH_MEMBER_1_EMAIL: E2E_MEMBERS.chromium.email,
  AUTH_MEMBER_1_NAME: E2E_MEMBERS.chromium.displayName,
  AUTH_MEMBER_2_EMAIL: E2E_MEMBERS["mobile-safari"].email,
  AUTH_MEMBER_2_NAME: E2E_MEMBERS["mobile-safari"].displayName,
  AUTH_MAIL_TRANSPORT: "capture",
  AUTH_MAIL_OUTBOX: E2E_OUTBOX,
};
