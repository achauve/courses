import { describe, expect, it } from "vitest";

import { normalizeLabel } from "./labels";

describe("normalizeLabel", () => {
  it("ignores case and spaces", () => {
    expect(normalizeLabel("  Crème   fraîche ")).toBe("crème fraîche");
    expect(normalizeLabel("ŒUFS")).toBe(normalizeLabel("œufs"));
  });

  it("keeps accents significant", () => {
    expect(normalizeLabel("Pâtes")).not.toBe(normalizeLabel("Pates"));
  });

  it("treats composed and decomposed accents alike", () => {
    expect(normalizeLabel("Cre\u0300me")).toBe(normalizeLabel("Crème"));
  });
});
