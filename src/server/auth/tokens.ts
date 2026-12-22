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

/**
 * Identifier of the account of an address (ticket #135): a keyed hash of the
 * normalised address, in its own context (`member`, apart from the `address`
 * of the challenges, so that an address never has the same value in both
 * places), shaped as a UUID for the columns that hold an account. The first
 * 128 bits of the HMAC, with the version set to 8 (a UUID whose content is
 * custom, RFC 9562) and the variant to the one of RFC 9562.
 *
 * Without the secret, it tells nothing of the address; another secret gives
 * another identifier to everyone.
 */
export function memberIdHash(
  secret: string,
  normalizedAddress: string,
): string {
  const bytes = Buffer.from(
    keyedHash(secret, "member", normalizedAddress).slice(0, 32),
    "hex",
  );
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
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
