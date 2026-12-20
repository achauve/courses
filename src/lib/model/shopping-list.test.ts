import { describe, expect, it } from "vitest";

import { addDays } from "./dates";
import { buildDemoData } from "./demo-data";
import { newId } from "./ids";
import { buildShoppingList, type ShoppingLine } from "./shopping-list";

const START = "2026-12-21";

function storeLabels(data: ReturnType<typeof buildDemoData>) {
  return new Map(data.stores.map((store) => [store.id, store.label]));
}

function find(lines: ShoppingLine[], label: string, storeId: string | null) {
  return lines.find((line) => line.label === label && line.storeId === storeId);
}

describe("buildShoppingList", () => {
  const data = buildDemoData(START);
  const stores = new Map(data.stores.map((store) => [store.label, store.id]));
  const supermarket = stores.get("Supermarché")!;
  const market = stores.get("Marché")!;
  const lines = buildShoppingList(data, START);

  it("merges identical labels of the same store and lists the dishes concerned", () => {
    const eggs = find(lines, "Œufs", supermarket)!;
    expect(
      eggs.sources.map(
        (source) => source.kind === "planned" && source.dishName,
      ),
    ).toEqual([
      "Salade niçoise",
      "Pâtes à la carbonara",
      "Quiche lorraine",
      "Omelette aux champignons",
    ]);
    expect(lines.filter((line) => line.label === "Œufs")).toHaveLength(1);
  });

  it("keeps one line per store for the same label", () => {
    // Tomatoes: taboulé at the supermarket, ratatouille at the market.
    expect(find(lines, "Tomates", supermarket)).toBeDefined();
    expect(find(lines, "Tomates", market)).toBeDefined();
  });

  it("moves an item to another store without touching the ingredient", () => {
    // The tomatoes of the salade niçoise default to the supermarket and were
    // moved to the market for this week.
    const atMarket = find(lines, "Tomates", market)!;
    expect(
      atMarket.sources.map(
        (source) => source.kind === "planned" && source.dishName,
      ),
    ).toEqual(["Salade niçoise", "Ratatouille"]);
    const ingredient = data.dishIngredients.find(
      (item) =>
        item.label === "Tomates" &&
        data.dishes.find((dish) => dish.id === item.dishId)?.name ===
          "Salade niçoise",
    )!;
    expect(ingredient.defaultStoreId).toBe(supermarket);
  });

  it("checks a line only when every source is checked", () => {
    const eggs = find(lines, "Œufs", supermarket)!;
    expect(eggs.sources.filter((source) => source.checked)).toHaveLength(1);
    expect(eggs.checked).toBe(false);
    expect(find(lines, "Baguette", stores.get("Boulangerie")!)!.checked).toBe(
      true,
    );
  });

  it("includes manual items and ingredients without a store", () => {
    expect(find(lines, "Papier toilette", supermarket)!.sources).toEqual([
      expect.objectContaining({ kind: "manual", checked: false }),
    ]);
    expect(find(lines, "Thym", null)).toBeDefined();
  });

  it("follows the rolling window", () => {
    // Day 0 leaves the window, nothing new enters: the gratin is gone.
    const tomorrow = buildShoppingList(data, addDays(START, 1));
    expect(lines.some((line) => line.label === "Lait")).toBe(true);
    expect(tomorrow.some((line) => line.label === "Lait")).toBe(false);
    // History is never part of the list: the past quiche does not add lardons twice.
    const lardons = find(lines, "Lardons", supermarket)!;
    expect(lardons.sources).toHaveLength(2);
  });

  it("makes a newly planned dish appear unchecked next to a bought one", () => {
    const eggsOnly = buildShoppingList(data, addDays(START, 1), 1);
    // Only the carbonara is planned that day, and its eggs are bought.
    expect(find(eggsOnly, "Œufs", supermarket)!.checked).toBe(true);
    const twoDays = buildShoppingList(data, addDays(START, 1), 2);
    // The quiche of the next day needs eggs too: the line is unchecked again.
    expect(find(twoDays, "Œufs", supermarket)!.checked).toBe(false);
  });

  it("leaves out deleted rows and conflict copies of ingredients", () => {
    const eggs = data.dishIngredients.filter((item) => item.label === "Œufs");
    const modified = {
      ...data,
      dishIngredients: [
        ...data.dishIngredients.map((item) =>
          item.id === eggs[0].id
            ? { ...item, deletedAt: "2026-12-20T10:00:00.000Z" }
            : item,
        ),
        {
          ...eggs[1],
          id: newId(),
          label: "Œufs bio",
          conflictOf: eggs[1].id,
          conflictKind: "edit" as const,
          conflictBy: newId(),
          conflictAt: "2026-12-20T10:00:00.000Z",
        },
      ],
      mealDishes: data.mealDishes.map((mealDish) =>
        mealDish.date === addDays(START, 5)
          ? { ...mealDish, deletedAt: "2026-12-20T10:00:00.000Z" }
          : mealDish,
      ),
    };
    const result = buildShoppingList(modified, START);
    expect(result.some((line) => line.label === "Œufs bio")).toBe(false);
    // Salade niçoise (deleted ingredient) and omelette (deleted meal) are gone.
    expect(find(result, "Œufs", supermarket)!.sources).toHaveLength(2);
  });

  it("keeps a conflict copy of a manual item on its own line", () => {
    const original = data.shoppingItems.find(
      (item) => item.label === "Papier toilette",
    )!;
    const copy = {
      ...original,
      id: newId(),
      checked: true,
      conflictOf: original.id,
      conflictKind: "edit" as const,
      conflictBy: newId(),
      conflictAt: "2026-12-20T10:00:00.000Z",
    };
    const result = buildShoppingList(
      { ...data, shoppingItems: [...data.shoppingItems, copy] },
      START,
    );
    const matching = result.filter((line) => line.label === "Papier toilette");
    expect(matching.map((line) => line.conflictOf)).toEqual(
      expect.arrayContaining([null, original.id]),
    );
    expect(matching).toHaveLength(2);
  });

  it("sorts lines by label and uses known stores only", () => {
    const labels = lines.map((line) => line.label);
    expect(labels).toEqual(
      [...labels].sort((a, b) => a.localeCompare(b, "fr")),
    );
    const known = storeLabels(data);
    for (const line of lines) {
      if (line.storeId !== null) expect(known.has(line.storeId)).toBe(true);
    }
  });
});
