/**
 * What the log says of a session: the name of the person, and a short
 * identifier that tells their phone from their computer.
 */
import { readAuthConfig } from "@/server/auth/config";
import { readSessionToken } from "@/server/auth/cookies";
import type { Session } from "@/server/auth/session";
import { hashToken, keyedHash } from "@/server/auth/tokens";

import { note } from "./api-log";

/**
 * Eight hexadecimal characters of a keyed hash of the hash of the session
 * token. The key is the secret of the server and the context is its own:
 * without the secret, the identifier cannot be linked to the hash the
 * database keeps, and the token is never in it.
 */
export function deviceOf(token: string, secret: string): string {
  return keyedHash(secret, "log:device", hashToken(token)).slice(0, 8);
}

/**
 * Notes the name and the device of a request the guard accepted. Called right
 * after `requireSession`, never before: nothing of an unchecked request is
 * read. Without a cookie (the identity of the tests), the name only.
 */
export function noteSession(request: Request, session: Session): void {
  try {
    note({ member: session.displayName });
    const token = readSessionToken(request);
    if (token === null) return;
    note({ device: deviceOf(token, readAuthConfig().secret) });
  } catch {
    // The configuration cannot be read: no device, and the call goes on.
  }
}
