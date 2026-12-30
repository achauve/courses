/** The session cookie: what it holds, its attributes, and how it is read. */
import { servesPlainHttpHere } from "./config";

/**
 * The name on plain HTTP on this machine, where a browser refuses the prefix
 * below, and everywhere before ticket #254.
 */
export const SESSION_COOKIE = "courses_session";

/**
 * The name everywhere else. A browser takes a cookie so named only from this
 * very host, over HTTPS and for every path: nothing else can set it.
 */
export const HOST_SESSION_COOKIE = `__Host-${SESSION_COOKIE}`;

/** 90 days, renewed at every sync. */
export const SESSION_LIFETIME_SECONDS = 90 * 24 * 60 * 60;

/** However much it is used, a session ends this long after the sign-in. */
export const SESSION_MAX_MONTHS = 6;

/**
 * When a session ends if it is not used any more: 90 days from `now`, and
 * never past six calendar months after the sign-in (the last day of the month
 * when it is too short: 31 August gives 28 February).
 */
export function sessionEnd(signedInAt: Date, now: Date): Date {
  const last = new Date(signedInAt);
  last.setUTCMonth(last.getUTCMonth() + SESSION_MAX_MONTHS);
  // Too short a month spills over into the next one.
  if (last.getUTCDate() !== signedInAt.getUTCDate()) last.setUTCDate(0);
  const idle = now.getTime() + SESSION_LIFETIME_SECONDS * 1000;
  return new Date(Math.min(idle, last.getTime()));
}

/**
 * Whether the cookie is Secure and held to this host: always, but on plain
 * HTTP on this machine, where a browser refuses such a cookie (Safari does).
 * That is the development server, and a production build whose `APP_URL` says
 * so (the end-to-end tests). Decided on the configuration only, never on the
 * request (ticket #325); always true on Vercel.
 *
 * `next build` writes NODE_ENV into the code: a build is in production
 * whatever the environment says when it starts.
 */
export function isSecureContext(): boolean {
  if (process.env.VERCEL_ENV) return true;
  if (process.env.NODE_ENV !== "production") return false;
  return !servesPlainHttpHere(process.env);
}

/** Value of a cookie of the request, or null. */
export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (header === null) return null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      return part.slice(index + 1).trim();
    }
  }
  return null;
}

const currentName = () =>
  isSecureContext() ? HOST_SESSION_COOKIE : SESSION_COOKIE;

function cookieHeader(
  value: string,
  maxAge: number,
  name = currentName(),
): string {
  return [
    `${name}=${value}`,
    "Path=/",
    `Max-Age=${maxAge}`,
    "HttpOnly",
    "SameSite=Lax",
    ...(isSecureContext() ? ["Secure"] : []),
  ].join("; ");
}

/** Set-Cookie header that gives a session to the browser, for 90 days. */
export function sessionCookie(token: string): string {
  return cookieHeader(token, SESSION_LIFETIME_SECONDS);
}

/**
 * Set-Cookie headers that take away the session kept under the name before
 * ticket #254. For a session that ends or is replaced, not for one renewed:
 * the version before this one still finds it if the deployment is rolled back.
 */
export function clearedPreviousCookie(): string[] {
  return isSecureContext() ? [cookieHeader("", 0, SESSION_COOKIE)] : [];
}

/** Set-Cookie headers that take the session away from the browser. */
export function clearedSessionCookies(): string[] {
  return [cookieHeader("", 0), ...clearedPreviousCookie()];
}

/**
 * Session token of the request, if it looks like one.
 *
 * A session opened before ticket #254 is still under the previous name, until
 * the next sync gives it the new one. That name counts only without the new
 * one. No browser holds it any more 90 days after this version is in
 * production: it then goes, with `clearedPreviousCookie`.
 */
export function readSessionToken(request: Request): string | null {
  const value =
    readCookie(request, currentName()) ?? readCookie(request, SESSION_COOKIE);
  return value !== null && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}
