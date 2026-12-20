/** The session cookie: what it holds, its attributes, and how it is read. */

export const SESSION_COOKIE = "courses_session";

/** 90 days, renewed at every sync. */
export const SESSION_LIFETIME_SECONDS = 90 * 24 * 60 * 60;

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

function cookieHeader(request: Request, value: string, maxAge: number): string {
  return [
    `${SESSION_COOKIE}=${value}`,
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

/** Set-Cookie header that takes the session away from the browser. */
export function clearedSessionCookie(request: Request): string {
  return cookieHeader(request, "", 0);
}

/** Session token of the request, if it looks like one. */
export function readSessionToken(request: Request): string | null {
  const value = readCookie(request, SESSION_COOKIE);
  return value !== null && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}
