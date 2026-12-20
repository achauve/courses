/**
 * Secrets of sign-in: the token of the link, the code, the session token, and
 * how each one is stored. Nothing is ever stored in clear.
 */
import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";

/** 256 random bits, for the link of an email and for a session. */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Six digits, uniformly drawn, leading zeros included. */
export function newCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

/**
 * Hash of a token. A token has 256 random bits: a plain hash cannot be
 * reversed, and lets the server find it by equality.
 */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Keyed hash of a value with few possibilities (a six-digit code, an address,
 * a network address): without the secret, the table of hashes tells nothing.
 * `context` keeps the hashes of different uses apart.
 */
export function keyedHash(
  secret: string,
  context: string,
  value: string,
): string {
  return createHmac("sha256", secret)
    .update(context)
    .update("\0")
    .update(value)
    .digest("hex");
}

/** Hash of the code of a challenge: bound to it, so a code fits no other. */
export function hashCode(
  secret: string,
  challengeId: string,
  code: string,
): string {
  return keyedHash(secret, `code:${challengeId}`, code);
}

/** Comparison of two hex hashes that takes the same time wherever they differ. */
export function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}
