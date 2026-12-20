import { describe, expect, it } from "vitest";

import { normalizeLabel, searchKey } from "./labels";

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

describe("searchKey", () => {
  it("ignores accents, case and ligatures", () => {
    expect(searchKey("Pâtes à la Carbonara")).toBe("pates a la carbonara");
    expect(searchKey("Œufs")).toBe("oeufs");
    expect(searchKey("  Crème   BRÛLÉE ")).toBe("creme brulee");
  });

  it("lets a search without accents find an accented name", () => {
    expect(searchKey("Gâteau de crêpes")).toContain(searchKey("crepe"));
  });
});
