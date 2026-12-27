import { describe, expect, it } from "vitest";

import type { DishView } from "@/lib/local-db/hooks";

import { mergeConsequences, mergeRefusal } from "./merge-text";

const dish = (name: string, changes: Partial<DishView> = {}) =>
  ({
    name,
    ingredients: [],
    categories: [],
    recipeUrl: null,
    defaultStore: null,
    conflictKind: null,
    ...changes,
  }) as unknown as DishView;
const things = (count: number) => Array.from({ length: count }) as never[];
/** Non-breaking spaces read as spaces. */
const plain = (sentences: string[]) =>
  sentences.map((sentence) => sentence.replaceAll("\u00a0", " "));

const kept = dish("Gratin");

describe("what a merge entails", () => {
  it("names all that is given up, and the meals that change", () => {
    const given = dish("Gratin dauphinois", {
      ingredients: things(3),
      categories: things(2),
      recipeUrl: "https://example.test/gratin",
      // Not used by a dish that has ingredients.
      defaultStore: { label: "Marché" } as never,
    });
    expect(
      plain(mergeConsequences(given, kept, { total: 12, upcoming: 2 })),
    ).toEqual([
      "« Gratin » est gardé tel quel.",
      "« Gratin dauphinois » est supprimé avec ses 3 ingrédients, ses catégories et son lien de recette.",
      "12 repas montreront « Gratin », dont 2 à venir : la liste de courses demandera ce qu’il faut pour « Gratin ».",
    ]);
  });

  it("says nothing of what the dish does not have", () => {
    expect(
      plain(mergeConsequences(dish("Pizza"), kept, { total: 0, upcoming: 0 })),
    ).toEqual([
      "« Gratin » est gardé tel quel.",
      "« Pizza » est supprimé.",
      "« Pizza » n’est dans aucun repas.",
    ]);
    expect(
      plain(
        mergeConsequences(
          dish("Pizza", { defaultStore: { label: "Marché" } as never }),
          kept,
          { total: 1, upcoming: 0 },
        ),
      ).slice(1),
    ).toEqual([
      "« Pizza » est supprimé avec son magasin.",
      "1 repas déjà passé montrera « Gratin ».",
    ]);
  });

  it("agrees with one thing given up, and one meal to come", () => {
    const given = dish("Pizza", {
      ingredients: things(1),
      categories: things(1),
    });
    expect(
      plain(mergeConsequences(given, kept, { total: 1, upcoming: 1 })).slice(1),
    ).toEqual([
      "« Pizza » est supprimé avec son ingrédient et sa catégorie.",
      "1 repas à venir montrera « Gratin » : la liste de courses demandera ce qu’il faut pour « Gratin ».",
    ]);
  });
});

describe("whether the checked dishes can be merged", () => {
  it("takes one or two, without a conflict to sort", () => {
    expect(mergeRefusal([kept])).toBeNull();
    expect(mergeRefusal([kept, kept])).toBeNull();
    expect(mergeRefusal([kept, kept, kept])).toBe(
      "Deux plats au plus à la fois",
    );
    expect(mergeRefusal([kept, dish("Pizza", { conflictKind: "edit" })])).toBe(
      "Triez d’abord le conflit",
    );
  });
});
