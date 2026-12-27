import { describe, expect, it } from "vitest";

import type { ShoppingLineView, ShoppingSection } from "@/lib/local-db/hooks";

import {
  foundLabel,
  isSearch,
  nothingFoundTitle,
  resultsLabel,
  searchSections,
} from "./search-list";

// Only what the search reads.
const section = (store: string | null, ...labels: string[]) =>
  ({
    store: store === null ? null : { id: store, label: store },
    lines: labels.map((label) => ({ key: label, label }) as ShoppingLineView),
  }) as ShoppingSection;

const found = (sections: ShoppingSection[], query: string) =>
  searchSections(sections, query).map(({ store, lines }) => [
    store?.id ?? null,
    ...lines.map((line) => line.label),
  ]);

describe("searchSections", () => {
  const list = [
    section("Marché", "Pâte feuilletée", "Ail", "PATATES"),
    section("Épicerie", "Œufs", "Crème fraîche"),
    section(null, "Papier", "Pâtes"),
  ];

  it("ignores the case, the accents and the spaces around", () => {
    expect(found(list, "pate")).toEqual([
      ["Marché", "Pâte feuilletée"],
      [null, "Pâtes"],
    ]);
    expect(found(list, "  PÂT ")).toEqual([
      ["Marché", "Pâte feuilletée", "PATATES"],
      [null, "Pâtes"],
    ]);
    expect(found(list, "oeuf")).toEqual([["Épicerie", "Œufs"]]);
  });

  it("finds a text anywhere in the label, in the order of the list", () => {
    expect(found(list, "fr")).toEqual([["Épicerie", "Crème fraîche"]]);
    expect(found(list, "ai")).toEqual([
      ["Marché", "Ail"],
      ["Épicerie", "Crème fraîche"],
    ]);
  });

  it("leaves out every store without a result, and changes no section given", () => {
    expect(found(list, "xyz")).toEqual([]);
    expect(list.map(({ lines }) => lines.length)).toEqual([3, 2, 2]);
  });
});

describe("the words of the search", () => {
  it("is a search once there is more than spaces", () => {
    expect(isSearch("")).toBe(false);
    expect(isSearch("   ")).toBe(false);
    expect(isSearch(" a")).toBe(true);
  });

  it("counts, and says what was not found", () => {
    expect([1, 2].map(resultsLabel)).toEqual(["1 résultat", "2 résultats"]);
    expect([0, 1, 2].map(foundLabel)).toEqual([
      "Aucun article trouvé",
      "1 article trouvé",
      "2 articles trouvés",
    ]);
    expect(nothingFoundTitle(" pate ")).toBe(
      "Aucun article ne contient «\u00a0pate\u00a0»",
    );
  });
});
