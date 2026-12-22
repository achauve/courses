import { describe, expect, it } from "vitest";

import type { CategoryView } from "@/lib/local-db/hooks";

import {
  carriedByLabel,
  categoryLabelError,
  deletionText,
  deletionTitle,
} from "./category-text";

describe("wording of the categories", () => {
  it("counts the dishes that carry a category", () => {
    expect(carriedByLabel(0)).toBe("Aucun plat");
    expect(carriedByLabel(1)).toBe("1 plat");
    expect(carriedByLabel(4)).toBe("4 plats");
  });

  it("says what a deletion entails", () => {
    expect(deletionTitle("Végé")).toBe(
      "Supprimer la catégorie «\u00a0Végé\u00a0» ?",
    );
    expect(deletionText(4)).toBe(
      "Elle sera retirée des 4 plats qui la portent. Les plats eux-mêmes ne sont pas supprimés.",
    );
    expect(deletionText(1)).toBe(
      "Elle sera retirée du plat qui la porte. Le plat lui-même n’est pas supprimé.",
    );
    expect(deletionText(0)).toBe("Aucun plat ne la porte pour l’instant.");
  });
});

describe("categoryLabelError", () => {
  const categories = [
    { id: "a", label: "Rapide" },
    { id: "b", label: "Végé" },
  ] as CategoryView[];

  it("requires a name", () => {
    expect(categoryLabelError("  ", categories)).toBe(
      "Donnez un nom à la catégorie.",
    );
  });

  it("refuses the name of another category, case and spaces aside", () => {
    expect(categoryLabelError(" végé ", categories)).toBe(
      "Cette catégorie existe déjà.",
    );
    expect(categoryLabelError("Vege", categories)).toBeNull();
  });

  it("lets a category keep its own name", () => {
    expect(categoryLabelError("RAPIDE", categories, "a")).toBeNull();
    expect(categoryLabelError("Rapide", categories, "b")).not.toBeNull();
  });
});
