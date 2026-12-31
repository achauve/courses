/** What every route of the server answers with, and from where it accepts. */
import { isIPv6 } from "node:net";

import { AUTH_ERRORS } from "@/lib/auth/protocol";

import { isLocalHost, servesPlainHttpHere } from "./auth/config";

/**
 * A JSON answer that is never stored anywhere: it depends on who asks. The
 * headers as pairs when one of them comes twice (`Set-Cookie`).
 */
export function answer(
  status: number,
  body: unknown,
  headers: Record<string, string> | [string, string][] = {},
): Response {
  const all = new Headers(headers);
  all.set("Cache-Control", "no-store");
  return Response.json(body, { status, headers: all });
}

/**
 * Refuses a request the application did not make itself, or returns null:
 * every call of ours is a `POST` made by a page of this host, with a body
 * announced as JSON, and has been since the first version of the routes. A
 * production build in local mode (`servesPlainHttpHere`) serves this machine
 * only: its pages are the only ones it answers (ticket #325).
 *
 * Never a 401: a request refused here says nothing of the session, and must
 * not lock the device. The codes are those of the sync routes too.
 */
export function refuseForeignRequest(request: Request): Response | null {
  if (!isSameOrigin(request)) {
    return answer(403, { error: AUTH_ERRORS.forbiddenOrigin });
  }
  if (!isJson(request)) {
    return answer(415, { error: AUTH_ERRORS.invalidRequest });
  }
  return null;
}

/** `application/json`, with or without parameters. */
function isJson(request: Request): boolean {
  const type = request.headers.get("content-type")?.split(";")[0];
  return type?.trim().toLowerCase() === "application/json";
}

/** A browser states the origin of every `POST`: one without is not ours. */
function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin === null) return false;
  const host =
    request.headers.get("x-forwarded-host") ??
    request.headers.get("host") ??
    new URL(request.url).host;
  // `next build` writes NODE_ENV into the code: never the development server.
  const localOnly =
    process.env.NODE_ENV === "production" && servesPlainHttpHere(process.env);
  try {
    const url = new URL(origin);
    return url.host === host && (!localOnly || isLocalHost(url.hostname));
  } catch {
    return false;
  }
}

/**
 * Network address the request comes from, as the hosting platform gives it
 * (Vercel sets `x-real-ip`, whatever the client sent). Without it, every
 * request counts as one origin. `x-forwarded-for` is not read: its first
 * entry is the client's to choose.
 *
 * Of an IPv6 address, the network only (its first 64 bits): it is what an
 * access provider gives to one customer, who picks the rest freely. Only used
 * to limit the pace of requests, never stored in clear.
 */
export function clientOrigin(request: Request): string {
  const address = request.headers.get("x-real-ip")?.trim();
  if (!address) return "unknown";
  if (!isIPv6(address)) return address;
  // An IPv4 address written as an IPv6 one is the same origin as in IPv4.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped !== null) return mapped[1]!;
  // Without the interface (`%eth0`), and the end written as IPv4 left out:
  // neither is in the first four groups.
  const [head, tail] = address.split("%")[0]!.split("::");
  const groups = (part: string | undefined) => (part ? part.split(":") : []);
  const before = groups(head);
  const after = groups(tail);
  const width = after.length + (after.at(-1)?.includes(".") ? 1 : 0);
  const zeros = Math.max(0, 8 - before.length - width);
  const all =
    tail === undefined
      ? before
      : [...before, ...Array<string>(zeros).fill("0"), ...after];
  const network = all.slice(0, 4).map((group) => parseInt(group, 16));
  return `${network.map((group) => group.toString(16)).join(":")}::/64`;
}

/** What `readJson` gives of a body larger than its limit. */
export const TOO_LARGE = Symbol("too large");

/**
 * The JSON of a request whose body holds in `maxBytes`; `TOO_LARGE` when it
 * does not, `undefined` when it is not JSON. A larger body is not read to its
 * end: refused on the length it states, or as soon as what arrives goes past
 * the limit.
 */
export async function readJson(
  request: Request,
  maxBytes: number,
): Promise<unknown> {
  if (Number(request.headers.get("content-length")) > maxBytes) {
    return TOO_LARGE;
  }
  if (request.body === null) return undefined;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        // Not waited for: the answer does not depend on it.
        reader.cancel().catch(() => {});
        return TOO_LARGE;
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch {
    return undefined;
  }
}

/** The same, for the routes that do not say why they refuse a body. */
export async function readSmallJson(
  request: Request,
  maxBytes: number,
): Promise<unknown> {
  const json = await readJson(request, maxBytes);
  return json === TOO_LARGE ? undefined : json;
}
