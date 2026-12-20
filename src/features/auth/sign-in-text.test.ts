import { describe, expect, it } from "vitest";

import {
  countdown,
  invalidCodeMessage,
  pendingChangesSubject,
  tooManyRequestsMessage,
} from "./sign-in-text";

describe("sign-in texts", () => {
  it("count tries, seconds and changes in French", () => {
    expect(invalidCodeMessage(2)).toBe(
      "Code incorrect. Vérifiez les six chiffres : il vous reste 2 essais.",
    );
    expect(invalidCodeMessage(1)).toContain("il vous reste 1 essai.");
    expect(countdown(42)).toBe("0:42");
    expect(countdown(60.2)).toBe("1:01");
    expect(tooManyRequestsMessage(30)).toContain("dans 30 s.");
    expect(tooManyRequestsMessage(3600)).toContain("dans 60 min.");
    expect(pendingChangesSubject(0)).toBe("Vos modifications");
    expect(pendingChangesSubject(1)).toBe("Votre modification");
    expect(pendingChangesSubject(2)).toBe("Vos 2 modifications");
  });
});
