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

export const E2E_ENV: Record<string, string> = {
  AUTH_MEMBER_1_EMAIL: E2E_MEMBERS.chromium.email,
  AUTH_MEMBER_1_NAME: E2E_MEMBERS.chromium.displayName,
  AUTH_MEMBER_2_EMAIL: E2E_MEMBERS["mobile-safari"].email,
  AUTH_MEMBER_2_NAME: E2E_MEMBERS["mobile-safari"].displayName,
  AUTH_MAIL_TRANSPORT: "capture",
  AUTH_MAIL_OUTBOX: E2E_OUTBOX,
};
