/** The session cookie: what it holds, its attributes, and how it is read. */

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

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Secure everywhere but plain HTTP on this machine: a browser refuses a
 * Secure cookie there (Safari does), and the tests run there. Always on a
 * hosting platform, whatever host a proxy forwards.
 */
export function isSecureContext(request: Request): boolean {
  if (process.env.VERCEL_ENV) return true;
  const url = new URL(request.url);
  return url.protocol === "https:" || !LOCAL_HOSTS.has(url.hostname);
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

const nameFor = (request: Request) =>
  isSecureContext(request) ? HOST_SESSION_COOKIE : SESSION_COOKIE;

function cookieHeader(
  request: Request,
  value: string,
  maxAge: number,
  name = nameFor(request),
): string {
  return [
    `${name}=${value}`,
    "Path=/",
    `Max-Age=${maxAge}`,
    "HttpOnly",
    "SameSite=Lax",
    ...(isSecureContext(request) ? ["Secure"] : []),
  ].join("; ");
}

/** Set-Cookie header that gives a session to the browser, for 90 days. */
export function sessionCookie(request: Request, token: string): string {
  return cookieHeader(request, token, SESSION_LIFETIME_SECONDS);
}

/**
 * Set-Cookie headers that take away the session kept under the name before
 * ticket #254. For a session that ends or is replaced, not for one renewed:
 * the version before this one still finds it if the deployment is rolled back.
 */
export function clearedPreviousCookie(request: Request): string[] {
  return isSecureContext(request)
    ? [cookieHeader(request, "", 0, SESSION_COOKIE)]
    : [];
}

/** Set-Cookie headers that take the session away from the browser. */
export function clearedSessionCookies(request: Request): string[] {
  return [cookieHeader(request, "", 0), ...clearedPreviousCookie(request)];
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
    readCookie(request, nameFor(request)) ??
    readCookie(request, SESSION_COOKIE);
  return value !== null && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}
