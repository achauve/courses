import { describe, expect, it } from "vitest";

import {
  applyCleanupFilter,
  CLEANUP_FILTER_LABELS,
  CLEANUP_FILTERS,
  cleanupEmptyText,
  cleanupResultLabel,
  similarGroupTitle,
} from "./cleanup-filters";

interface TestDish {
  id: string;
  name: string;
  categories: string[];
  ingredients: string[];
}

const dish = (
  id: string,
  name: string,
  { categories = ["Rapide"], ingredients = ["Sel"] } = {},
): TestDish => ({ id, name, categories, ingredients });

// In the order of the table: by name.
const DISHES = [
  dish("chili", "Chili sin carne", { ingredients: [] }),
  dish("chili-carne", "Chili sin carne rapide"),
  dish("gratin", "Gratin dauphinois"),
  dish("gratin-mamie", "Gratin dauphinois de mamie", {
    categories: [],
    ingredients: [],
  }),
  dish("lasagnes", "Lasagnes", { categories: [] }),
  dish("tarte", "Tarte aux pommes"),
];

const MEALS: Record<string, number> = { chili: 2, gratin: 3, lasagnes: 1 };
const context = { mealCount: (id: string) => MEALS[id] ?? 0 };

const ids = (list: { id: string }[]) => list.map((item) => item.id);

describe("the cleanup filters", () => {
  it("come in the order of the design, with their labels", () => {
    expect(
      CLEANUP_FILTERS.map((filter) => CLEANUP_FILTER_LABELS[filter]),
    ).toEqual([
      "Sans catégorie",
      "Sans ingrédient",
      "Jamais planifié",
      "Noms proches",
    ]);
  });

  it("count the dishes each filter keeps", () => {
    expect(applyCleanupFilter(DISHES, null, context).counts).toEqual({
      noCategory: 2,
      noIngredient: 2,
      neverPlanned: 3,
      similarNames: 4,
    });
  });

  it("keep every dish without a filter", () => {
    const result = applyCleanupFilter(DISHES, null, context);
    expect(result.dishes).toEqual(DISHES);
    expect(result.groups).toBeNull();
  });

  it("« Sans catégorie » keeps the dishes without any category", () => {
    const result = applyCleanupFilter(DISHES, "noCategory", context);
    expect(ids(result.dishes)).toEqual(["gratin-mamie", "lasagnes"]);
    expect(result.groups).toBeNull();
  });

  it("« Sans ingrédient » keeps the dishes without any ingredient", () => {
    expect(
      ids(applyCleanupFilter(DISHES, "noIngredient", context).dishes),
    ).toEqual(["chili", "gratin-mamie"]);
  });

  it("« Jamais planifié » keeps the dishes in no meal, past or planned", () => {
    expect(
      ids(applyCleanupFilter(DISHES, "neverPlanned", context).dishes),
    ).toEqual(["chili-carne", "gratin-mamie", "tarte"]);
  });

  it("« Noms proches » keeps the grouped dishes, group after group", () => {
    const result = applyCleanupFilter(DISHES, "similarNames", context);
    expect(ids(result.dishes)).toEqual([
      "chili",
      "chili-carne",
      "gratin",
      "gratin-mamie",
    ]);
    expect(
      result.groups?.map((group) => ({
        title: similarGroupTitle(group),
        dishes: ids(group.dishes),
      })),
    ).toEqual([
      {
        title: "Noms proches de « Chili sin carne »",
        dishes: ["chili", "chili-carne"],
      },
      {
        title: "Noms proches de « Gratin dauphinois »",
        dishes: ["gratin", "gratin-mamie"],
      },
    ]);
  });

  it("count among the dishes the search and the other filters leave", () => {
    // What a search for « gratin » leaves.
    const found = DISHES.filter((item) => item.name.startsWith("Gratin"));
    expect(applyCleanupFilter(found, null, context).counts).toEqual({
      noCategory: 1,
      noIngredient: 1,
      neverPlanned: 1,
      similarNames: 2,
    });
    // A close name the search leaves out joins no group.
    const chili = DISHES.filter((item) => item.id === "chili");
    expect(applyCleanupFilter(chili, "similarNames", context)).toEqual({
      counts: {
        noCategory: 0,
        noIngredient: 1,
        neverPlanned: 0,
        similarNames: 0,
      },
      dishes: [],
      groups: [],
    });
  });

  it("find nothing in an empty notebook", () => {
    const result = applyCleanupFilter([], "noCategory", context);
    expect(result.dishes).toEqual([]);
    expect(Object.values(result.counts)).toEqual([0, 0, 0, 0]);
  });
});

describe("the wording of the cleanup filters", () => {
  it("recalls the filter on the result line", () => {
    expect(cleanupResultLabel(2, 15, "noIngredient")).toBe(
      "2 plats sur 15 · Sans ingrédient",
    );
    expect(cleanupResultLabel(1, 15, "similarNames")).toBe(
      "1 plat sur 15 · Noms proches",
    );
  });

  it("says why a filter is empty, for all dishes or the dishes found", () => {
    expect(cleanupEmptyText("noCategory", false)).toBe(
      "Tous vos plats ont au moins une catégorie.",
    );
    expect(cleanupEmptyText("noCategory", true)).toBe(
      "Tous les plats trouvés ont au moins une catégorie.",
    );
    expect(cleanupEmptyText("noIngredient", false)).toBe(
      "Tous vos plats ont au moins un ingrédient.",
    );
    expect(cleanupEmptyText("neverPlanned", false)).toBe(
      "Tous vos plats ont déjà été prévus dans un repas.",
    );
    expect(cleanupEmptyText("similarNames", false)).toBe(
      "Aucun de vos plats n’a un nom proche d’un autre.",
    );
    expect(cleanupEmptyText("similarNames", true)).toBe(
      "Aucun des plats trouvés n’a un nom proche d’un autre.",
    );
  });
});
