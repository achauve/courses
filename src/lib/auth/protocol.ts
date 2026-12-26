/**
 * What the sign-in routes take and give, shared by the browser and the
 * server. Sign-in is the only part of the application that needs the
 * network: the screens read the local database.
 */
import { z } from "zod";

export const AUTH_PATHS = {
  request: "/api/auth/request",
  verify: "/api/auth/verify",
  signOut: "/api/auth/logout",
  devices: "/api/auth/devices",
  disconnect: "/api/auth/devices/disconnect",
} as const;

/**
 * Header by which a device says whether the application is installed: on an
 * iPhone, the application and Safari each have their own session, and nothing
 * else tells them apart for sure (ticket #220).
 */
export const DISPLAY_HEADER = "X-Courses-Display";
export const DISPLAY_MODES = {
  installed: "installed",
  browser: "browser",
} as const;

/** The sign-in page: the only one a locked device shows (ticket #116). */
export const SIGN_IN_PAGE = "/connexion";

/** How long a code and its link hold. */
export const CODE_VALIDITY_MINUTES = 10;
/** Tries of a code, the right one included. */
export const CODE_ATTEMPTS = 3;
export const CODE_LENGTH = 6;
/** Wait before another email can be asked for the same address. */
export const RESEND_DELAY_SECONDS = 60;

export const AUTH_ERRORS = {
  invalidRequest: "invalid_request",
  invalidEmail: "invalid_email",
  /**
   * No longer sent (ticket #114): every address gets the same answer. Kept
   * for a server of the previous version.
   */
  notAllowed: "not_allowed",
  tooManyRequests: "too_many_requests",
  invalidCode: "invalid_code",
  /** The device holds another account: no session was opened. */
  otherAccount: "other_account",
  expired: "expired",
  forbiddenOrigin: "forbidden_origin",
  unavailable: "unavailable",
} as const;

const EMAIL_MAX_LENGTH = 254;
const UUID_LENGTH = 36;
const TOKEN_LENGTH = 43;

/**
 * An address: one « @ », no space, and a dot inside the domain, neither its
 * first nor its last character. `abort`: a value of the wrong length stops
 * there, here and below, and no pattern is run on it.
 */
export const emailSchema = z
  .string()
  .trim()
  .max(EMAIL_MAX_LENGTH, { abort: true })
  .regex(/^[^\s@]+@[^\s@][^\s@.]*\.[^\s@]+$/);

export const signInRequestSchema = z.object({ email: z.string() });

/** The email left: the code goes with this challenge. */
export const signInRequestedSchema = z.object({
  challengeId: z.uuid(),
  expiresAt: z.string(),
  resendAfter: z.number().int().min(0),
});
export type SignInRequested = z.infer<typeof signInRequestedSchema>;

/**
 * The address of the account the device holds, if it holds one: a code of
 * another account then opens no session at all, since what waits on the
 * device must not leave under another name (ticket #116).
 */
const accountOfDevice = z.string().max(EMAIL_MAX_LENGTH).optional();

export const verifyRequestSchema = z.union([
  z.object({
    account: accountOfDevice,
    challengeId: z.string().length(UUID_LENGTH, { abort: true }).pipe(z.uuid()),
    code: z.string().length(CODE_LENGTH, { abort: true }).regex(/^\d+$/),
  }),
  z.object({
    account: accountOfDevice,
    token: z
      .string()
      .length(TOKEN_LENGTH, { abort: true })
      .regex(/^[A-Za-z0-9_-]+$/),
  }),
]);
export type VerifyRequest = z.infer<typeof verifyRequestSchema>;

/**
 * What describes a connected device: closed lists, « unknown » for anything
 * else, so that nothing of the text of the browser is ever kept.
 */
export const DEVICE_BROWSERS = [
  "safari",
  "chrome",
  "firefox",
  "edge",
  "opera",
  "samsung",
  "unknown",
] as const;
export const DEVICE_SYSTEMS = [
  "iphone",
  "ipad",
  "mac",
  "windows",
  "android",
  "linux",
  "unknown",
] as const;
export type DeviceBrowser = (typeof DEVICE_BROWSERS)[number];
export type DeviceSystem = (typeof DEVICE_SYSTEMS)[number];

/** A code a later version of the server knows reads as « unknown ». */
export const deviceSchema = z.object({
  id: z.uuid(),
  isCurrent: z.boolean(),
  browser: z.enum(DEVICE_BROWSERS).catch("unknown"),
  system: z.enum(DEVICE_SYSTEMS).catch("unknown"),
  isInstalled: z.boolean(),
  connectedAt: z.iso.datetime(),
  lastSeenAt: z.iso.datetime(),
});
export type Device = z.infer<typeof deviceSchema>;
export const devicesSchema = z.object({ devices: z.array(deviceSchema) });
export type Devices = z.infer<typeof devicesSchema>;

/** One device, or all the others. */
export const disconnectRequestSchema = z.union([
  z.strictObject({ id: z.uuid() }),
  z.strictObject({ others: z.literal(true) }),
]);
export type DisconnectRequest = z.infer<typeof disconnectRequestSchema>;
/** The devices that were: those only will empty themselves. */
export const disconnectedSchema = z.object({
  disconnected: z.array(z.uuid()),
});
export type Disconnected = z.infer<typeof disconnectedSchema>;

/** Signed in: who, as the application shows it. */
export const signedInSchema = z.object({
  email: z.string(),
  displayName: z.string(),
});
export type SignedIn = z.infer<typeof signedInSchema>;

export const authErrorSchema = z.object({
  error: z.string(),
  attemptsLeft: z.number().int().min(0).optional(),
  retryAfter: z.number().int().min(0).optional(),
});
export type AuthErrorBody = z.infer<typeof authErrorSchema>;
