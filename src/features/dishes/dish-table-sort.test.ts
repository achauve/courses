import { describe, expect, it } from "vitest";

import type { DishView, MealUse } from "@/lib/local-db/hooks";
import type { Category } from "@/lib/model/schema";

import {
  DEFAULT_SORT,
  nextSort,
  recipeHost,
  sortDishes,
  type DishSort,
} from "./dish-table-sort";

const category = (label: string) => ({ id: label, label }) as Category;

function dish(name: string, fields: Partial<DishView> = {}): DishView {
  return {
    id: name,
    name,
    course: "main",
    recipeUrl: null,
    categories: [],
    ingredients: [],
    pending: false,
    conflictOf: null,
    conflictKind: null,
    ...fields,
  } as DishView;
}

const names = (dishes: DishView[]) => dishes.map((item) => item.name);
const sorted = (
  dishes: DishView[],
  sort: DishSort,
  uses = new Map<string, MealUse>(),
) => names(sortDishes(dishes, uses, sort));
const up = (key: DishSort["key"]): DishSort => ({
  key,
  direction: "ascending",
});
const down = (key: DishSort["key"]): DishSort => ({
  key,
  direction: "descending",
});

describe("a click on a header", () => {
  it("sorts by its column from the start, then the other way round", () => {
    expect(DEFAULT_SORT).toEqual(up("name"));
    expect(nextSort(DEFAULT_SORT, "name")).toEqual(down("name"));
    expect(nextSort(down("name"), "name")).toEqual(up("name"));
    expect(nextSort(down("name"), "meals")).toEqual(up("meals"));
  });
});

describe("order of the table", () => {
  it("sorts names accents and case aside, numbers in their order", () => {
    const dishes = [
      dish("éclair"),
      dish("Endives"),
      dish("Eau"),
      dish("Soupe 10"),
      dish("Soupe 9"),
    ];
    expect(sorted(dishes, up("name"))).toEqual([
      "Eau",
      "éclair",
      "Endives",
      "Soupe 9",
      "Soupe 10",
    ]);
    expect(sorted(dishes, down("name"))).toEqual([
      "Soupe 10",
      "Soupe 9",
      "Endives",
      "éclair",
      "Eau",
    ]);
  });

  it("keeps equal dishes by name, from A to Z in both directions", () => {
    const dishes = [
      dish("Tarte", { course: "dessert" }),
      dish("Mousse", { course: "dessert" }),
      dish("Velouté", { course: "starter" }),
    ];
    expect(sorted(dishes, up("course"))).toEqual([
      "Velouté",
      "Mousse",
      "Tarte",
    ]);
    expect(sorted(dishes, down("course"))).toEqual([
      "Mousse",
      "Tarte",
      "Velouté",
    ]);
  });

  it("puts a conflict copy right after its original, whatever the order", () => {
    const dishes = [
      dish("Gratin", { id: "gratin", course: "main" }),
      dish("Tian", {
        id: "copy",
        course: "starter",
        conflictOf: "gratin",
        conflictKind: "edit",
      }),
      dish("Mousse", { course: "dessert" }),
    ];
    expect(sorted(dishes, up("name"))).toEqual(["Gratin", "Tian", "Mousse"]);
    expect(sorted(dishes, down("name"))).toEqual(["Mousse", "Gratin", "Tian"]);
    expect(sorted(dishes, down("course"))).toEqual([
      "Mousse",
      "Gratin",
      "Tian",
    ]);
    // Without its original (filtered out), a copy is a dish like another.
    expect(sorted(dishes.slice(1), up("name"))).toEqual(["Mousse", "Tian"]);
  });

  it("sorts categories on the first one, the dishes without one last", () => {
    const dishes = [
      dish("A", { categories: [category("Rapide")] }),
      dish("B"),
      dish("C", { categories: [category("Au four"), category("Végé")] }),
    ];
    expect(sorted(dishes, up("categories"))).toEqual(["C", "A", "B"]);
    expect(sorted(dishes, down("categories"))).toEqual(["B", "A", "C"]);
  });

  it("puts the dishes with a recipe link first, by site", () => {
    const dishes = [
      dish("A"),
      dish("B", { recipeUrl: "https://www.carnet.example/b" }),
      dish("C", { recipeUrl: "https://atelier.example/c" }),
    ];
    expect(sorted(dishes, up("recipe"))).toEqual(["C", "B", "A"]);
    expect(sorted(dishes, down("recipe"))).toEqual(["A", "B", "C"]);
  });

  it("sorts on the number of ingredients and of meals", () => {
    const line = {} as DishView["ingredients"][number];
    const dishes = [
      dish("A", { ingredients: [line, line] }),
      dish("B"),
      dish("C", { ingredients: [line] }),
    ];
    expect(sorted(dishes, up("ingredients"))).toEqual(["B", "C", "A"]);

    const uses = new Map<string, MealUse>([
      ["A", { count: 3, lastDate: "2026-12-01", nextDate: null }],
      ["C", { count: 1, lastDate: null, nextDate: "2026-12-24" }],
    ]);
    expect(sorted(dishes, up("meals"), uses)).toEqual(["B", "C", "A"]);
    expect(sorted(dishes, down("meals"), uses)).toEqual(["A", "C", "B"]);
  });

  it("sorts on the day shown in « Dernier », « Jamais » the oldest", () => {
    const dishes = [dish("A"), dish("B"), dish("C"), dish("D")];
    const uses = new Map<string, MealUse>([
      // The past meal is shown, not the planned one.
      ["A", { count: 2, lastDate: "2026-12-12", nextDate: "2026-12-30" }],
      ["B", { count: 1, lastDate: null, nextDate: "2026-12-24" }],
      ["C", { count: 1, lastDate: "2024-03-02", nextDate: null }],
    ]);
    expect(sorted(dishes, up("last"), uses)).toEqual(["D", "C", "A", "B"]);
    expect(sorted(dishes, down("last"), uses)).toEqual(["B", "A", "C", "D"]);
  });
});

describe("site of a recipe link", () => {
  it("drops www., and gives nothing for an address it would not open", () => {
    expect(recipeHost("https://www.cuisine.example/boeuf")).toBe(
      "cuisine.example",
    );
    expect(recipeHost("http://carnet.example")).toBe("carnet.example");
    expect(recipeHost(null)).toBeNull();
    expect(recipeHost("javascript:alert(1)")).toBeNull();
  });
});
