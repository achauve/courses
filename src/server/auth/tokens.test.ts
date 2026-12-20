// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  hashCode,
  hashToken,
  keyedHash,
  newCode,
  newToken,
  sameHash,
} from "./tokens";

describe("secrets of sign-in", () => {
  it("draws tokens of 256 bits and codes of six digits", () => {
    const tokens = new Set(Array.from({ length: 50 }, newToken));
    expect(tokens.size).toBe(50);
    for (const token of tokens) expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    for (let i = 0; i < 200; i += 1) expect(newCode()).toMatch(/^\d{6}$/);
  });

  it("hashes a code with the secret and its challenge: it fits no other", () => {
    const code = "042917";
    const hash = hashCode("secret-a", "challenge-1", code);

    expect(hash).not.toContain(code);
    expect(sameHash(hash, hashCode("secret-a", "challenge-1", code))).toBe(
      true,
    );
    expect(sameHash(hash, hashCode("secret-b", "challenge-1", code))).toBe(
      false,
    );
    expect(sameHash(hash, hashCode("secret-a", "challenge-2", code))).toBe(
      false,
    );
    expect(keyedHash("s", "address", "a@b.c")).not.toBe(
      keyedHash("s", "origin", "a@b.c"),
    );
  });

  it("hashes a token without keeping it", () => {
    const token = newToken();
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(token)).not.toContain(token);
    expect(sameHash(hashToken(token), "00")).toBe(false);
  });
});
