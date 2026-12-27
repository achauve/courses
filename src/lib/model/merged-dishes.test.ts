import { describe, expect, it } from "vitest";

import { mealDishId } from "./ids";
import { replacementOf, shownDishOf, shownMealDishes } from "./merged-dishes";
import { newRowDefaults, type MealDish } from "./schema";

const DELETED = "2026-12-20T10:00:00.000Z";
const DAY = "2026-12-21";

const live = (id: string) => ({ id, deletedAt: null, mergedInto: null });
const deleted = (id: string) => ({ ...live(id), deletedAt: DELETED });
const merged = (id: string, into: string) => ({
  ...deleted(id),
  mergedInto: into,
});

const planned = (
  dishId: string,
  changes: Partial<MealDish> = {},
): MealDish => ({
  ...newRowDefaults(),
  id: mealDishId(DAY, "dinner", dishId),
  date: DAY,
  slot: "dinner",
  dishId,
  ...changes,
});

describe("the dish shown for a dish", () => {
  it("is itself, live or deleted, unless it was merged", () => {
    const shown = shownDishOf([live("a"), deleted("b"), merged("c", "a")]);
    expect(["a", "b", "c", "unknown"].map(shown)).toEqual([
      "a",
      "b",
      "a",
      "unknown",
    ]);
  });

  it("is the last one of a chain, in whatever order the dishes come", () => {
    const dishes = [merged("a", "b"), merged("b", "c"), live("c")];
    for (const order of [dishes, dishes.toReversed()]) {
      expect(["a", "b", "c"].map(shownDishOf(order))).toEqual(["c", "c", "c"]);
    }
  });

  it("is the kept dish, deleted since", () => {
    expect(shownDishOf([merged("a", "b"), deleted("b")])("a")).toBe("b");
  });

  it("is itself again once brought back, whatever it was merged into", () => {
    const back = { ...merged("a", "b"), deletedAt: null };
    expect(shownDishOf([back, live("b")])("a")).toBe("a");
    expect(shownDishOf([merged("z", "a"), back, live("b")])("z")).toBe("a");
  });

  it("is itself when the merges go round: each into the other, or itself", () => {
    const shown = shownDishOf([
      merged("a", "b"),
      merged("b", "a"),
      merged("c", "a"),
      merged("d", "d"),
    ]);
    expect(["a", "b", "c", "d"].map(shown)).toEqual(["a", "b", "c", "d"]);
  });

  it("is the last one this device knows", () => {
    const shown = shownDishOf([merged("a", "b"), merged("b", "not here")]);
    expect(shown("a")).toBe("b");
  });
});

describe("the dish that would replace a dish", () => {
  const back = { ...merged("a", "b"), deletedAt: null };

  it("is the end of its merge, for a dish that is back", () => {
    expect(replacementOf([back, merged("b", "c"), live("c")], back)).toBe("c");
  });

  it("is none for an ordinary dish, nor when the merges go round", () => {
    expect(replacementOf([live("a")], live("a"))).toBeNull();
    expect(replacementOf([back, merged("b", "a")], back)).toBeNull();
  });
});

describe("the dishes of the meals", () => {
  it("are the rows as they are without any merge", () => {
    const rows = [planned("a"), planned("b", { deletedAt: DELETED })];
    const shown = shownMealDishes({
      dishes: [live("a"), live("b")],
      mealDishes: rows,
    });
    expect(shown).toEqual([rows[0]]);
    expect(shown[0]).toBe(rows[0]);
  });

  it("keep the identifier of their row, with the dish they show", () => {
    expect(
      shownMealDishes({
        dishes: [merged("a", "b"), live("b")],
        mealDishes: [planned("a")],
      }),
    ).toEqual([{ ...planned("a"), dishId: "b" }]);
  });

  it("show once a dish and the ones merged into it, through its own row", () => {
    const dishes = [merged("a", "b"), live("b"), merged("c", "b")];
    const rows = [planned("a"), planned("b"), planned("c")];
    for (const mealDishes of [rows, rows.toReversed()]) {
      expect(shownMealDishes({ dishes, mealDishes })).toEqual([planned("b")]);
    }
  });

  it("show it through the same row on every device when it has none", () => {
    const dishes = [merged("a", "b"), live("b"), merged("c", "b")];
    const rows = [planned("a"), planned("c")];
    const shown = shownMealDishes({ dishes, mealDishes: rows });
    expect(shown).toHaveLength(1);
    expect(shownMealDishes({ dishes, mealDishes: rows.toReversed() })).toEqual(
      shown,
    );
  });

  it("show it in every other meal, and every version set aside", () => {
    const dishes = [merged("a", "b"), live("b")];
    const rows = [
      planned("b"),
      planned("a", { id: "lunch", slot: "lunch" }),
      planned("a", { id: "copy", conflictOf: "x", conflictKind: "edit" }),
    ];
    expect(
      shownMealDishes({ dishes, mealDishes: rows }).map((row) => [
        row.id,
        row.dishId,
      ]),
    ).toEqual([
      [rows[0].id, "b"],
      ["lunch", "b"],
      ["copy", "b"],
    ]);
  });
});
