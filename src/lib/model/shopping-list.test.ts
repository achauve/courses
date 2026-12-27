import { describe, expect, it } from "vitest";

import { addDays } from "./dates";
import { buildDemoData } from "./demo-data";
import {
  mealDishId,
  newId,
  plannedShoppingItemId,
  shoppingDishId,
  shoppingOrderId,
  shoppingPlaceId,
} from "./ids";
import { normalizeLabel } from "./labels";
import {
  newRowDefaults,
  type Dish,
  type DishIngredient,
  type MealDish,
  type ShoppingDish,
  type ShoppingItem,
  type ShoppingOrder,
  type ShoppingPlace,
} from "./schema";
import {
  buildShoppingList,
  compareAdded,
  compareLines,
  dishLineStore,
  isLineNotUrgent,
  isNotUrgent,
  isRemoved,
  type ShoppingLine,
} from "./shopping-list";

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

  it("sorts lines in the order of addition and uses known stores only", () => {
    const ranks = lines.map((line) => line.addedRank);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    const known = storeLabels(data);
    for (const line of lines) {
      if (line.storeId !== null) expect(known.has(line.storeId)).toBe(true);
    }
  });
});

describe("buildShoppingList, dishes without ingredient", () => {
  const data = buildDemoData(START);
  const stores = new Map(data.stores.map((store) => [store.label, store.id]));
  const market = stores.get("Marché")!;
  const lasagna = {
    ...newRowDefaults(),
    id: newId(),
    name: "Lasagnes",
    recipeUrl: null,
    course: "main" as const,
    defaultStoreId: null,
    mergedInto: null,
  };
  const tuesday = addDays(START, 1);
  const thursday = addDays(START, 3);
  const meal = (date: string, slot: "lunch" | "dinner" = "dinner") => ({
    ...newRowDefaults(),
    id: mealDishId(date, slot, lasagna.id),
    date,
    slot,
    dishId: lasagna.id,
  });
  const onTuesday = meal(tuesday);
  const onThursday = meal(thursday, "lunch");
  const state = (
    mealDish: { id: string },
    changes: Partial<ShoppingDish>,
  ): ShoppingDish => ({
    ...newRowDefaults(),
    id: shoppingDishId(mealDish.id),
    mealDishId: mealDish.id,
    storeId: null,
    storeOverridden: false,
    checked: false,
    checkedAt: null,
    notUrgent: null,
    notUrgentAt: null,
    removed: null,
    removedAt: null,
    ...changes,
  });
  const ingredient = {
    ...newRowDefaults(),
    id: newId(),
    dishId: lasagna.id,
    label: "Feuilles de lasagne",
    position: 1,
    defaultStoreId: null,
  };
  const withLasagna = (
    changes: Partial<Parameters<typeof buildShoppingList>[0]> = {},
  ) =>
    buildShoppingList(
      {
        ...data,
        dishes: [...data.dishes, lasagna],
        mealDishes: [...data.mealDishes, onTuesday],
        shoppingDishes: [],
        ...changes,
      },
      START,
    );

  it("shows a planned dish without ingredient under its own name, with no store", () => {
    const line = find(withLasagna(), "Lasagnes", null)!;
    expect(line.checked).toBe(false);
    expect(line.sources).toEqual([
      {
        kind: "dish",
        itemId: shoppingDishId(onTuesday.id),
        mealDishId: onTuesday.id,
        dishId: lasagna.id,
        dishName: "Lasagnes",
        date: tuesday,
        slot: "dinner",
        checked: false,
        notUrgent: false,
      },
    ]);
  });

  it("leaves the list when the meal leaves the window or the dish leaves the meal", () => {
    const removed = withLasagna({
      mealDishes: [
        ...data.mealDishes,
        { ...onTuesday, deletedAt: "2026-12-21T09:00:00.000Z" },
      ],
    });
    expect(removed.some((line) => line.label === "Lasagnes")).toBe(false);
    const later = buildShoppingList(
      {
        ...data,
        dishes: [...data.dishes, lasagna],
        mealDishes: [...data.mealDishes, onTuesday],
      },
      addDays(START, 2),
    );
    expect(later.some((line) => line.label === "Lasagnes")).toBe(false);
  });

  it("takes the checked state and the store of its occurrence", () => {
    const checked = withLasagna({
      shoppingDishes: [
        state(onTuesday, { checked: true, checkedAt: "2026-12-21T09:00:00Z" }),
      ],
    });
    expect(find(checked, "Lasagnes", null)!.checked).toBe(true);

    const moved = withLasagna({
      shoppingDishes: [state(onTuesday, { storeId: market })],
    });
    expect(find(moved, "Lasagnes", null)).toBeUndefined();
    expect(find(moved, "Lasagnes", market)).toBeDefined();
  });

  it("ignores a deleted state and a conflict copy of the state", () => {
    const lines = withLasagna({
      shoppingDishes: [
        state(onTuesday, {
          checked: true,
          deletedAt: "2026-12-21T09:00:00.000Z",
        }),
        state(onTuesday, {
          id: newId(),
          checked: true,
          storeId: market,
          conflictOf: shoppingDishId(onTuesday.id),
          conflictKind: "edit",
          conflictBy: newId(),
          conflictAt: "2026-12-21T09:00:00.000Z",
        }),
      ],
    });
    expect(lines.filter((line) => line.label === "Lasagnes")).toEqual([
      expect.objectContaining({ storeId: null, checked: false }),
    ]);
  });

  it("merges the meals of the same dish, checked only when every meal is", () => {
    const lines = withLasagna({
      mealDishes: [...data.mealDishes, onTuesday, onThursday],
      shoppingDishes: [state(onTuesday, { checked: true })],
    });
    const line = find(lines, "Lasagnes", null)!;
    expect(line.sources.map((source) => source.checked)).toEqual([true, false]);
    expect(line.checked).toBe(false);
  });

  it("is replaced by the ingredients once the dish has one, and comes back with its state", () => {
    const bought = [state(onTuesday, { checked: true })];
    const withIngredient = withLasagna({
      dishIngredients: [...data.dishIngredients, ingredient],
      shoppingDishes: bought,
    });
    expect(withIngredient.some((line) => line.label === "Lasagnes")).toBe(
      false,
    );
    // The check of the dish is not handed to its ingredient.
    expect(find(withIngredient, "Feuilles de lasagne", null)!.checked).toBe(
      false,
    );

    const ingredientRemoved = withLasagna({
      dishIngredients: [
        ...data.dishIngredients,
        { ...ingredient, deletedAt: "2026-12-21T09:00:00.000Z" },
      ],
      shoppingDishes: bought,
      shoppingItems: [
        ...data.shoppingItems,
        {
          ...newRowDefaults(),
          id: plannedShoppingItemId(onTuesday.id, ingredient.id),
          kind: "planned",
          label: null,
          mealDishId: onTuesday.id,
          dishIngredientId: ingredient.id,
          storeId: null,
          storeOverridden: false,
          checked: false,
          checkedAt: null,
          notUrgent: null,
          notUrgentAt: null,
          removed: null,
          removedAt: null,
        },
      ],
    });
    expect(find(ingredientRemoved, "Lasagnes", null)!.checked).toBe(true);
    expect(
      ingredientRemoved.some((line) => line.label === "Feuilles de lasagne"),
    ).toBe(false);
  });

  it("merges with an article or an ingredient of the same label in the same store", () => {
    const manual = {
      ...newRowDefaults(),
      id: newId(),
      kind: "manual" as const,
      label: "lasagnes",
      mealDishId: null,
      dishIngredientId: null,
      storeId: null,
      storeOverridden: false,
      checked: false,
      checkedAt: null,
      notUrgent: null,
      notUrgentAt: null,
      removed: null,
      removedAt: null,
    };
    const lines = withLasagna({
      shoppingItems: [...data.shoppingItems, manual],
    });
    expect(
      find(lines, "Lasagnes", null)!.sources.map((source) => source.kind),
    ).toEqual(["dish", "manual"]);

    const elsewhere = withLasagna({
      shoppingItems: [...data.shoppingItems, { ...manual, storeId: market }],
    });
    expect(
      elsewhere.filter((line) => line.label.toLowerCase() === "lasagnes"),
    ).toHaveLength(2);
  });

  describe("with a default store (ticket #101)", () => {
    const grocer = stores.get("Supermarché")!;
    const manual = {
      ...newRowDefaults(),
      id: newId(),
      kind: "manual" as const,
      label: "Sel",
      mealDishId: null,
      dishIngredientId: null,
      storeId: null,
      storeOverridden: false,
      checked: false,
      checkedAt: null,
      notUrgent: null,
      notUrgentAt: null,
      removed: null,
      removedAt: null,
    };

    it("puts a dish that was not moved in the default store, checked or not", () => {
      expect(
        find(withLasagna({ defaultStoreId: market }), "Lasagnes", market),
      ).toBeDefined();
      const checked = withLasagna({
        defaultStoreId: market,
        shoppingDishes: [state(onTuesday, { checked: true })],
      });
      expect(find(checked, "Lasagnes", market)!.checked).toBe(true);
      // Another default store: it follows.
      expect(
        find(withLasagna({ defaultStoreId: grocer }), "Lasagnes", grocer),
      ).toBeDefined();
    });

    it("keeps an ingredient without store and an article without store out of it", () => {
      const lines = withLasagna({
        defaultStoreId: market,
        dishIngredients: [
          ...data.dishIngredients,
          { ...ingredient, dishId: data.dishes[0]!.id },
        ],
        shoppingItems: [...data.shoppingItems, manual],
      });
      expect(find(lines, "Sel", null)).toBeDefined();
      expect(find(lines, "Feuilles de lasagne", null)).toBeDefined();
    });

    it("leaves a dish moved by hand where it was put, « Sans magasin » included", () => {
      const lines = withLasagna({
        defaultStoreId: market,
        mealDishes: [...data.mealDishes, onTuesday, onThursday],
        shoppingDishes: [
          state(onTuesday, { storeId: grocer, storeOverridden: true }),
          state(onThursday, { storeId: null, storeOverridden: true }),
        ],
      });
      expect(find(lines, "Lasagnes", grocer)!.sources[0]).toMatchObject({
        mealDishId: onTuesday.id,
      });
      expect(find(lines, "Lasagnes", null)!.sources[0]).toMatchObject({
        mealDishId: onThursday.id,
      });
      expect(find(lines, "Lasagnes", market)).toBeUndefined();
    });

    it("keeps a dish moved by a device of before in its store", () => {
      // Its rows have the store, not the mark.
      const lines = withLasagna({
        defaultStoreId: market,
        shoppingDishes: [state(onTuesday, { storeId: grocer })],
      });
      expect(find(lines, "Lasagnes", grocer)).toBeDefined();
    });

    it("merges with an article of the same label of the default store, no longer with one without store", () => {
      const lines = withLasagna({
        defaultStoreId: market,
        shoppingItems: [
          ...data.shoppingItems,
          { ...manual, label: "lasagnes", storeId: market },
          { ...manual, id: newId(), label: "Lasagnes" },
        ],
      });
      expect(
        find(lines, "Lasagnes", market)!.sources.map((source) => source.kind),
      ).toEqual(["dish", "manual"]);
      expect(
        find(lines, "Lasagnes", null)!.sources.map((source) => source.kind),
      ).toEqual(["manual"]);
    });
  });

  describe("with a store of its own (ticket #124)", () => {
    const grocer = stores.get("Supermarché")!;
    const baker = stores.get("Boulangerie")!;
    const ownStore = { ...lasagna, defaultStoreId: baker };

    it("reads, in order: the occurrence put by hand, the store of the dish, the default store, none", () => {
      expect(dishLineStore(undefined, baker, market)).toBe(baker);
      expect(dishLineStore(undefined, null, market)).toBe(market);
      expect(dishLineStore(undefined, null, null)).toBeNull();
      const movedHere = state(onTuesday, {
        storeId: grocer,
        storeOverridden: true,
      });
      expect(dishLineStore(movedHere, baker, market)).toBe(grocer);
      const noStore = state(onTuesday, {
        storeId: null,
        storeOverridden: true,
      });
      expect(dishLineStore(noStore, baker, market)).toBeNull();
      // Checked, never moved: it follows the dish.
      const checked = state(onTuesday, { checked: true });
      expect(dishLineStore(checked, baker, market)).toBe(baker);
    });

    it("puts the dish in its store before the default one, and a move by hand before both", () => {
      const lines = withLasagna({
        defaultStoreId: market,
        dishes: [...data.dishes, ownStore],
        mealDishes: [...data.mealDishes, onTuesday, onThursday],
        shoppingDishes: [
          state(onThursday, { storeId: grocer, storeOverridden: true }),
        ],
      });
      expect(find(lines, "Lasagnes", baker)!.sources[0]).toMatchObject({
        mealDishId: onTuesday.id,
      });
      expect(find(lines, "Lasagnes", grocer)!.sources[0]).toMatchObject({
        mealDishId: onThursday.id,
      });
      expect(find(lines, "Lasagnes", market)).toBeUndefined();
    });

    it("leaves the store of the dish aside once it has an ingredient", () => {
      const lines = withLasagna({
        defaultStoreId: market,
        dishes: [...data.dishes, ownStore],
        dishIngredients: [...data.dishIngredients, ingredient],
      });
      expect(find(lines, "Lasagnes", baker)).toBeUndefined();
      expect(find(lines, "Feuilles de lasagne", null)).toBeDefined();
    });
  });

  it("works without any state given", () => {
    const lines = buildShoppingList(
      {
        dishes: [lasagna],
        dishIngredients: [],
        mealDishes: [onTuesday],
        shoppingItems: [],
      },
      START,
    );
    expect(lines.map((line) => line.label)).toEqual(["Lasagnes"]);
  });
});

// --- Ticket #138 ----------------------------------------------------------

const STORE = "00000000-0000-4000-8000-0000000000e1";
const OTHER_STORE = "00000000-0000-4000-8000-0000000000e2";
const T = (time: string) => `2026-12-21T${time}:00.000Z`;

function manual(
  label: string,
  changes: Partial<ShoppingItem> = {},
): ShoppingItem {
  return {
    ...newRowDefaults(),
    id: newId(),
    kind: "manual",
    label,
    mealDishId: null,
    dishIngredientId: null,
    storeId: STORE,
    storeOverridden: false,
    checked: false,
    checkedAt: null,
    notUrgent: null,
    notUrgentAt: null,
    removed: null,
    removedAt: null,
    ...changes,
  };
}

/** A row as the server sent it, created `version`-th (ticket #158). */
function synced<Row extends ShoppingItem | MealDish>(
  row: Row,
  version: number,
): Row {
  return {
    ...row,
    createdAt: T("08:00"),
    updatedAt: T("08:00"),
    serverVersion: version + 1,
    createdVersion: version,
  };
}

function place(
  label: string,
  position: number | null,
  chosenAt = T("09:00"),
  storeId: string | null = STORE,
): ShoppingPlace {
  const labelKey = normalizeLabel(label);
  return {
    ...newRowDefaults(),
    id: shoppingPlaceId(storeId, labelKey),
    storeId,
    labelKey,
    position,
    positionChosenAt: chosenAt,
  };
}

function reset(resetAt: string, storeId: string | null = STORE): ShoppingOrder {
  return {
    ...newRowDefaults(),
    id: shoppingOrderId(storeId),
    storeId,
    resetAt,
    resetChosenAt: resetAt,
  };
}

function listOf(
  shoppingItems: ShoppingItem[],
  shoppingPlaces: ShoppingPlace[] = [],
  shoppingOrders: ShoppingOrder[] = [],
): ShoppingLine[] {
  return buildShoppingList(
    {
      dishes: [],
      dishIngredients: [],
      mealDishes: [],
      shoppingItems,
      shoppingPlaces,
      shoppingOrders,
    },
    START,
  );
}

describe("« pas urgent », for this list only (ticket #138)", () => {
  const marked = { notUrgent: true, notUrgentAt: T("10:00") } as const;

  it("is never set at first: null says nothing", () => {
    expect(isNotUrgent(manual("Moutarde"))).toBe(false);
    expect(isNotUrgent(manual("Moutarde", { notUrgent: false }))).toBe(false);
    expect(isNotUrgent(undefined)).toBe(false);
  });

  it("holds while the article is not bought", () => {
    expect(isNotUrgent(manual("Moutarde", marked))).toBe(true);
  });

  it("falls at the purchase, without a write", () => {
    const bought = manual("Moutarde", {
      ...marked,
      checked: true,
      checkedAt: T("10:05"),
    });
    expect(isNotUrgent(bought)).toBe(false);
  });

  it("falls when checked then unchecked: the article is to buy again", () => {
    // Unchecking writes the time of the gesture in `checkedAt`.
    const unchecked = manual("Moutarde", {
      ...marked,
      checked: false,
      checkedAt: T("10:10"),
    });
    expect(isNotUrgent(unchecked)).toBe(false);
    expect(listOf([unchecked])[0]).toMatchObject({ notUrgent: false });
  });

  it("holds when set after the last check or uncheck", () => {
    const again = manual("Moutarde", {
      checked: false,
      checkedAt: T("09:00"),
      ...marked,
    });
    expect(isNotUrgent(again)).toBe(true);
  });

  it("makes a line « pas urgent » only while it is not checked", () => {
    const [line] = listOf([manual("Moutarde", marked)]);
    expect(line).toMatchObject({ checked: false, notUrgent: true });
    expect(line.sources[0]).toMatchObject({ notUrgent: true });
  });

  it("does not count a checked source of the line", () => {
    const lines = listOf([
      manual("Moutarde", { notUrgent: true, notUrgentAt: T("11:00") }),
      manual("Moutarde", {
        checked: true,
        checkedAt: T("10:00"),
      }),
    ]);
    // Two sources, the only one still to buy « pas urgent »: the line is.
    expect(lines).toHaveLength(1);
    expect(lines[0].notUrgent).toBe(true);
    expect(isLineNotUrgent([])).toBe(false);
  });

  it("is « pas urgent » only when every source still to buy is (decision 9)", () => {
    expect(isLineNotUrgent([{ notUrgent: true }, { notUrgent: true }])).toBe(
      true,
    );
    expect(isLineNotUrgent([{ notUrgent: true }, { notUrgent: false }])).toBe(
      false,
    );
    expect(isLineNotUrgent([{ notUrgent: false }])).toBe(false);
  });

  it("comes back to buy when a meal added asks for the article again (decision 9)", () => {
    const dish = {
      ...newRowDefaults(),
      id: newId(),
      name: "Plat",
      recipeUrl: null,
      course: "main" as const,
      defaultStoreId: null,
      mergedInto: null,
    };
    const ingredient = {
      ...newRowDefaults(),
      id: newId(),
      dishId: dish.id,
      label: "Moutarde",
      position: 1,
      defaultStoreId: STORE,
    };
    const meal = {
      ...newRowDefaults(),
      id: mealDishId(START, "dinner", dish.id),
      date: START,
      slot: "dinner" as const,
      dishId: dish.id,
    };
    const marked = manual("Moutarde", {
      notUrgent: true,
      notUrgentAt: T("10:00"),
    });
    const before = buildShoppingList(
      {
        dishes: [dish],
        dishIngredients: [ingredient],
        mealDishes: [],
        shoppingItems: [marked],
      },
      START,
    );
    expect(before.map((line) => line.notUrgent)).toEqual([true]);

    const after = buildShoppingList(
      {
        dishes: [dish],
        dishIngredients: [ingredient],
        mealDishes: [meal],
        shoppingItems: [marked],
      },
      START,
    );
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ checked: false, notUrgent: false });
    expect(after[0].sources).toHaveLength(2);
  });

  it("comes back to buy when moved to a store where the label is already to buy (decision 9)", () => {
    const lines = listOf([
      manual("Moutarde", {
        notUrgent: true,
        notUrgentAt: T("10:00"),
        storeId: OTHER_STORE,
      }),
      manual("moutarde", { storeId: OTHER_STORE }),
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ storeId: OTHER_STORE, notUrgent: false });
  });

  it("stays « pas urgent » when moved to a store where the label is not yet (decision 7)", () => {
    const lines = listOf([
      manual("Moutarde", {
        notUrgent: true,
        notUrgentAt: T("10:00"),
        storeId: OTHER_STORE,
      }),
      manual("Ail", { storeId: OTHER_STORE }),
    ]);
    expect(lines.find((line) => line.label === "Moutarde")).toMatchObject({
      storeId: OTHER_STORE,
      notUrgent: true,
    });
  });

  it("stays « pas urgent » beside a source of the label already taken", () => {
    const lines = listOf([
      manual("Moutarde", { notUrgent: true, notUrgentAt: T("10:00") }),
      manual("moutarde", { checked: true, checkedAt: T("09:00") }),
    ]);
    expect(lines[0].notUrgent).toBe(true);
  });

  it("follows the article to another store, alone there", () => {
    const lines = listOf([
      manual("Moutarde", { ...marked, storeId: OTHER_STORE }),
    ]);
    expect(lines[0]).toMatchObject({ storeId: OTHER_STORE, notUrgent: true });
  });

  it("is read on a planned ingredient and a dish without ingredient too", () => {
    const withIngredient = {
      ...newRowDefaults(),
      id: newId(),
      name: "Plat A",
      recipeUrl: null,
      course: "main" as const,
      defaultStoreId: null,
      mergedInto: null,
    };
    const without = { ...withIngredient, id: newId(), name: "Plat B" };
    const ingredient = {
      ...newRowDefaults(),
      id: newId(),
      dishId: withIngredient.id,
      label: "Moutarde",
      position: 1,
      defaultStoreId: STORE,
    };
    const mealDishes = [withIngredient, without].map((dish) => ({
      ...newRowDefaults(),
      id: mealDishId(START, "lunch", dish.id),
      date: START,
      slot: "lunch" as const,
      dishId: dish.id,
    }));
    const lines = buildShoppingList(
      {
        dishes: [withIngredient, without],
        dishIngredients: [ingredient],
        mealDishes,
        shoppingItems: [
          {
            ...manual("x"),
            id: plannedShoppingItemId(mealDishes[0].id, ingredient.id),
            kind: "planned",
            label: null,
            mealDishId: mealDishes[0].id,
            dishIngredientId: ingredient.id,
            storeId: null,
            ...marked,
          },
        ],
        shoppingDishes: [
          {
            ...newRowDefaults(),
            id: shoppingDishId(mealDishes[1].id),
            mealDishId: mealDishes[1].id,
            storeId: null,
            storeOverridden: false,
            checked: false,
            checkedAt: null,
            removed: null,
            removedAt: null,
            ...marked,
          },
        ],
      },
      START,
    );
    // Two stores: only shown apart.
    expect(
      Object.fromEntries(lines.map((line) => [line.label, line.notUrgent])),
    ).toEqual({ Moutarde: true, "Plat B": true });
  });
});

describe("the order of a store, remembered (ticket #138)", () => {
  const labels = (lines: ShoppingLine[]) => lines.map((line) => line.label);
  // Added in this order (ticket #158).
  const items = ["Café", "Beurre", "Pâtes", "Ail"].map((label, index) =>
    synced(manual(label), index + 1),
  );

  it("is in the order of addition while nothing was placed", () => {
    expect(labels(listOf(items))).toEqual(["Café", "Beurre", "Pâtes", "Ail"]);
  });

  it("shows the placed lines by their place, then the others in the order of addition", () => {
    const lines = listOf(items, [place("Pâtes", 1), place("café", 2)]);
    expect(labels(lines)).toEqual(["Pâtes", "Café", "Beurre", "Ail"]);
    expect(lines.map((line) => line.position)).toEqual([1, 2, null, null]);
  });

  it("knows a label again by `normalizeLabel`, in its store only", () => {
    const lines = listOf(items, [
      place("  PÂTES ", 1),
      place("Ail", 0, T("09:00"), OTHER_STORE),
    ]);
    expect(labels(lines)).toEqual(["Pâtes", "Café", "Beurre", "Ail"]);
  });

  it("has a place of its own for « Sans magasin »", () => {
    const lines = listOf(
      items.map((item) => ({ ...item, storeId: null })),
      [place("Café", 1, T("09:00"), null), place("Beurre", 1)],
    );
    expect(labels(lines)).toEqual(["Café", "Beurre", "Pâtes", "Ail"]);
  });

  it("finds the order again when the list is emptied then filled", () => {
    const places = [place("Pâtes", 1), place("Ail", 2), place("Beurre", 3)];
    expect(labels(listOf([], places))).toEqual([]);
    const again = ["Beurre", "Pâtes", "Ail"].map((label) => manual(label));
    expect(labels(listOf(again, places))).toEqual(["Pâtes", "Ail", "Beurre"]);
  });

  it("takes a place of null as no place", () => {
    const lines = listOf(items, [place("Pâtes", null), place("Café", 1)]);
    expect(labels(lines)).toEqual(["Café", "Beurre", "Pâtes", "Ail"]);
  });

  it("ignores the places chosen before the store went back to the order of addition", () => {
    const places = [
      place("Pâtes", 1, T("09:00")),
      place("Café", 2, T("11:00")),
    ];
    expect(labels(listOf(items, places, [reset(T("10:00"))]))).toEqual([
      "Café",
      "Beurre",
      "Pâtes",
      "Ail",
    ]);
    // The reset of another store changes nothing here.
    expect(
      labels(listOf(items, places, [reset(T("10:00"), OTHER_STORE)])),
    ).toEqual(["Pâtes", "Café", "Beurre", "Ail"]);
  });

  it("puts a copy kept aside after a conflict at the place of its label", () => {
    const original = synced(manual("Café"), 1);
    // The server inserts a copy after its original.
    const copy = synced(
      manual("Café", {
        conflictOf: original.id,
        conflictKind: "edit",
        conflictBy: newId(),
        conflictAt: T("10:00"),
      }),
      3,
    );
    const lines = listOf(
      [original, copy, synced(manual("Ail"), 2)],
      [place("Café", 1)],
    );
    expect(lines.map((line) => [line.label, line.conflictOf])).toEqual([
      ["Café", null],
      ["Café", original.id],
      ["Ail", null],
    ]);
  });
});

// --- Ticket #158 ----------------------------------------------------------

describe("the order of addition (ticket #158)", () => {
  const labels = (lines: ShoppingLine[]) => lines.map((line) => line.label);

  function dish(name: string): Dish {
    return {
      ...newRowDefaults(),
      id: newId(),
      name,
      recipeUrl: null,
      course: "main",
      defaultStoreId: null,
      mergedInto: null,
    };
  }

  function ingredient(
    of: Dish,
    label: string,
    position: number,
    defaultStoreId: string | null = STORE,
  ): DishIngredient {
    return {
      ...newRowDefaults(),
      id: newId(),
      dishId: of.id,
      label,
      position,
      defaultStoreId,
    };
  }

  function planned(of: Dish, date = START): MealDish {
    return {
      ...newRowDefaults(),
      id: mealDishId(date, "dinner", of.id),
      date,
      slot: "dinner",
      dishId: of.id,
    };
  }

  const build = (
    input: Partial<Parameters<typeof buildShoppingList>[0]>,
  ): ShoppingLine[] =>
    buildShoppingList(
      {
        dishes: [],
        dishIngredients: [],
        mealDishes: [],
        shoppingItems: [],
        ...input,
      },
      START,
    );

  it("shows the articles typed by hand in the order they were added, not from A to Z", () => {
    const lines = listOf([
      synced(manual("Pain"), 7),
      synced(manual("Yaourts"), 3),
      synced(manual("Beurre"), 5),
    ]);
    expect(labels(lines)).toEqual(["Yaourts", "Beurre", "Pain"]);
  });

  it("puts a new article at the end, and keeps the places chosen by hand first", () => {
    const items = [
      synced(manual("Pain"), 1),
      synced(manual("Yaourts"), 2),
      synced(manual("Beurre"), 3),
    ];
    const newer = synced(manual("Ail"), 4);
    expect(labels(listOf([...items, newer], [place("Beurre", 1)]))).toEqual([
      "Beurre",
      "Pain",
      "Yaourts",
      "Ail",
    ]);
  });

  it("keeps the order of the text of an import: one push, one `createdAt`", () => {
    // `createdAt` is the time the push began, the same for all.
    const pasted = ["Tomates", "Courgettes", "Aubergines", "Ail"].map(
      (label, index) => ({
        ...synced(manual(label), 10 + index),
        createdAt: T("08:30"),
      }),
    );
    expect(labels(listOf([...pasted].reverse()))).toEqual([
      "Tomates",
      "Courgettes",
      "Aubergines",
      "Ail",
    ]);
  });

  it("puts the articles not sent yet at the end, in the order of the queue", () => {
    const sent = synced(manual("Pain"), 50);
    const first = manual("Yaourts");
    const second = manual("Beurre");
    const lines = build({
      shoppingItems: [second, sent, first],
      pendingOrder: new Map([
        [second.id, 9],
        [first.id, 4],
      ]),
    });
    expect(labels(lines)).toEqual(["Pain", "Yaourts", "Beurre"]);
    // Without the queue, by label among themselves, after the others.
    expect(labels(listOf([second, sent, first]))).toEqual([
      "Pain",
      "Beurre",
      "Yaourts",
    ]);
  });

  it("puts the rows of before the order of creation first, by `createdAt`", () => {
    const before = (label: string, time: string) => ({
      ...synced(manual(label), 1),
      createdAt: T(time),
      createdVersion: null,
    });
    const lines = listOf([
      synced(manual("Ail"), 2),
      before("Pain", "07:00"),
      before("Yaourts", "06:00"),
      // A row of a device of before: no column at all.
      { ...before("Beurre", "06:30"), createdVersion: undefined },
    ]);
    expect(labels(lines)).toEqual(["Yaourts", "Beurre", "Pain", "Ail"]);
  });

  it("counts an ingredient as added when its dish is planned, mixed with the articles by hand", () => {
    const gratin = dish("Gratin");
    const lines = build({
      dishes: [gratin],
      dishIngredients: [ingredient(gratin, "Pommes de terre", 1)],
      mealDishes: [synced(planned(gratin), 2)],
      shoppingItems: [synced(manual("Pain"), 1), synced(manual("Ail"), 3)],
    });
    expect(labels(lines)).toEqual(["Pain", "Pommes de terre", "Ail"]);
  });

  it("keeps the ingredients of a dish together, in the order of its sheet, one added later included", () => {
    const gratin = dish("Gratin");
    const lines = build({
      dishes: [gratin],
      dishIngredients: [
        ingredient(gratin, "Lait", 3),
        ingredient(gratin, "Pommes de terre", 1),
        // Added to the sheet after the dish was planned.
        { ...ingredient(gratin, "Ail", 2), createdAt: T("12:00") },
      ],
      mealDishes: [synced(planned(gratin), 2)],
      shoppingItems: [synced(manual("Pain"), 1), synced(manual("Beurre"), 3)],
    });
    expect(labels(lines)).toEqual([
      "Pain",
      "Pommes de terre",
      "Ail",
      "Lait",
      "Beurre",
    ]);
  });

  it("counts a dish without ingredient as added when it is planned", () => {
    const lasagna = dish("Lasagnes");
    const lines = build({
      dishes: [lasagna],
      mealDishes: [synced(planned(lasagna), 2)],
      shoppingItems: [
        synced(manual("Pain", { storeId: null }), 3),
        synced(manual("Ail", { storeId: null }), 1),
      ],
    });
    expect(labels(lines)).toEqual(["Ail", "Lasagnes", "Pain"]);
  });

  it("puts a line of several sources at the place of the oldest: a meal added later does not move it", () => {
    const quiche = dish("Quiche");
    const omelette = dish("Omelette");
    const lines = build({
      dishes: [quiche, omelette],
      dishIngredients: [
        ingredient(quiche, "Œufs", 1),
        ingredient(omelette, "Œufs", 1),
      ],
      mealDishes: [
        synced(planned(quiche), 2),
        synced(planned(omelette, addDays(START, 1)), 4),
      ],
      shoppingItems: [synced(manual("Pain"), 1), synced(manual("Ail"), 3)],
    });
    expect(labels(lines)).toEqual(["Pain", "Œufs", "Ail"]);
    expect(lines[1].sources).toHaveLength(2);
  });

  it("puts an article bought, then asked for again, at the end", () => {
    const lines = listOf([
      synced(manual("Lait", { checked: true, checkedAt: T("09:00") }), 1),
      synced(manual("Pain"), 2),
      synced(manual("lait"), 3),
    ]);
    expect(labels(lines)).toEqual(["Pain", "Lait"]);
    expect(lines[1].checked).toBe(false);
  });

  it("follows the same order in « Pas urgent » and among the checked ones", () => {
    const marked = { notUrgent: true, notUrgentAt: T("10:00") } as const;
    const taken = { checked: true, checkedAt: T("10:00") } as const;
    const lines = listOf([
      synced(manual("Pain", marked), 4),
      synced(manual("Yaourts", taken), 3),
      synced(manual("Beurre", marked), 2),
      synced(manual("Ail", taken), 1),
    ]);
    const part = (keep: (line: ShoppingLine) => boolean) =>
      labels(lines.filter(keep));
    expect(part((line) => line.notUrgent)).toEqual(["Beurre", "Pain"]);
    expect(part((line) => line.checked)).toEqual(["Ail", "Yaourts"]);
  });

  it("keeps the moment of an article moved, unchecked or out of « Pas urgent »", () => {
    // Moved from another store and unchecked: its rank is that of its
    // creation, between the two others of the store.
    const lines = listOf([
      synced(manual("Pain"), 1),
      synced(
        manual("Beurre", {
          checked: false,
          checkedAt: T("11:00"),
          notUrgent: false,
          notUrgentAt: T("10:30"),
        }),
        2,
      ),
      synced(manual("Ail"), 3),
    ]);
    expect(labels(lines)).toEqual(["Pain", "Beurre", "Ail"]);
  });

  it("puts a dish planned again in another meal at the end, and one put back in its meal at its place", () => {
    const quiche = dish("Quiche");
    const lardons = ingredient(quiche, "Lardons", 1);
    // Put back in the same meal: the same row, restored, keeps its number.
    const back = build({
      dishes: [quiche],
      dishIngredients: [lardons],
      mealDishes: [synced(planned(quiche), 1)],
      shoppingItems: [synced(manual("Pain"), 2)],
    });
    expect(labels(back)).toEqual(["Lardons", "Pain"]);
    // Moved to another day: removed, then planned there, a new row.
    const moved = build({
      dishes: [quiche],
      dishIngredients: [lardons],
      mealDishes: [
        { ...synced(planned(quiche), 1), deletedAt: T("12:00") },
        synced(planned(quiche, addDays(START, 2)), 3),
      ],
      shoppingItems: [synced(manual("Pain"), 2)],
    });
    expect(labels(moved)).toEqual(["Pain", "Lardons"]);
  });

  it("is settled to the end: rank, place in the sheet, label, identifier", () => {
    const moment = {
      tier: 1 as const,
      at: 5,
      position: 0,
      label: "Pain",
      id: "b",
    };
    expect(compareAdded(moment, { ...moment, at: 6 })).toBeLessThan(0);
    expect(
      compareAdded(moment, { ...moment, tier: 0, at: 99 }),
    ).toBeGreaterThan(0);
    expect(compareAdded(moment, { ...moment, position: 1 })).toBeLessThan(0);
    expect(compareAdded(moment, { ...moment, label: "Riz" })).toBeLessThan(0);
    expect(compareAdded(moment, { ...moment, id: "a" })).toBeGreaterThan(0);
    expect(compareAdded(moment, moment)).toBe(0);
    const line = { key: "b", label: "Pain", position: null, addedRank: 2 };
    expect(compareLines(line, { ...line, addedRank: 3 })).toBeLessThan(0);
    expect(compareLines(line, { ...line, position: 9 })).toBeGreaterThan(0);
    expect(compareLines(line, { ...line, key: "a" })).toBeGreaterThan(0);
  });
});

describe("an article of the menu taken out of the list (ticket #159)", () => {
  const taken = { removed: true, removedAt: T("10:00") } as const;
  const labels = (lines: ShoppingLine[]) => lines.map((line) => line.label);

  const capers: Dish = {
    ...newRowDefaults(),
    id: newId(),
    name: "Plat aux câpres",
    recipeUrl: null,
    course: "main",
    defaultStoreId: null,
    mergedInto: null,
  };
  const gratin: Dish = { ...capers, id: newId(), name: "Gratin" };
  const caper: DishIngredient = {
    ...newRowDefaults(),
    id: newId(),
    dishId: capers.id,
    label: "Câpres",
    position: 1,
    defaultStoreId: STORE,
  };
  const meal = (of: Dish, date = START): MealDish => ({
    ...newRowDefaults(),
    id: mealDishId(date, "dinner", of.id),
    date,
    slot: "dinner",
    dishId: of.id,
  });
  const monday = meal(capers);
  const tuesday = meal(capers, addDays(START, 1));
  const gratinMonday = meal(gratin);

  /** The state of « Câpres » in a meal. */
  const caperState = (
    of: MealDish,
    changes: Partial<ShoppingItem> = {},
  ): ShoppingItem =>
    manual("x", {
      id: plannedShoppingItemId(of.id, caper.id),
      kind: "planned",
      label: null,
      mealDishId: of.id,
      dishIngredientId: caper.id,
      storeId: null,
      ...changes,
    });
  const gratinState = (changes: Partial<ShoppingDish> = {}): ShoppingDish => ({
    ...newRowDefaults(),
    id: shoppingDishId(gratinMonday.id),
    mealDishId: gratinMonday.id,
    storeId: null,
    storeOverridden: false,
    checked: false,
    checkedAt: null,
    notUrgent: null,
    notUrgentAt: null,
    removed: null,
    removedAt: null,
    ...changes,
  });

  const build = (
    input: Partial<Parameters<typeof buildShoppingList>[0]>,
  ): ShoppingLine[] =>
    buildShoppingList(
      {
        dishes: [capers, gratin],
        dishIngredients: [caper],
        mealDishes: [monday, gratinMonday],
        shoppingItems: [],
        ...input,
      },
      START,
    );

  describe("isRemoved", () => {
    it("is never set at first: null says nothing, false is put back", () => {
      expect(isRemoved(undefined)).toBe(false);
      expect(isRemoved(caperState(monday))).toBe(false);
      expect(
        isRemoved(
          caperState(monday, { removed: false, removedAt: T("10:00") }),
        ),
      ).toBe(false);
    });

    it("holds when set after the last check and the last « pas urgent »", () => {
      expect(isRemoved(caperState(monday, taken))).toBe(true);
      expect(
        isRemoved(
          caperState(monday, {
            ...taken,
            checked: true,
            checkedAt: T("09:59"),
            notUrgent: false,
            notUrgentAt: T("09:58"),
          }),
        ),
      ).toBe(true);
    });

    it("falls at a later check or uncheck, and at a later « pas urgent »", () => {
      expect(
        isRemoved(
          caperState(monday, {
            ...taken,
            checked: true,
            checkedAt: T("10:01"),
          }),
        ),
      ).toBe(false);
      expect(
        isRemoved(
          caperState(monday, {
            ...taken,
            notUrgent: true,
            notUrgentAt: T("10:01"),
          }),
        ),
      ).toBe(false);
    });

    it("loses at the same millisecond: the purchase and « pas urgent » win", () => {
      expect(
        isRemoved(
          caperState(monday, {
            ...taken,
            checked: true,
            checkedAt: T("10:00"),
          }),
        ),
      ).toBe(false);
      expect(
        isRemoved(
          caperState(monday, {
            ...taken,
            notUrgent: true,
            notUrgentAt: T("10:00"),
          }),
        ),
      ).toBe(false);
    });

    it("put back later than a check: shown, in the state of the check", () => {
      const back = caperState(monday, {
        checked: true,
        checkedAt: T("10:01"),
        removed: false,
        removedAt: T("10:05"),
      });
      expect(isRemoved(back)).toBe(false);
      const lines = build({ shoppingItems: [back] });
      expect(lines.find((line) => line.label === "Câpres")).toMatchObject({
        checked: true,
      });
    });
  });

  it("leaves out an ingredient and a dish without ingredient taken out, the menu as it is", () => {
    const lines = build({
      shoppingItems: [caperState(monday, taken)],
      shoppingDishes: [gratinState(taken)],
    });
    expect(lines).toEqual([]);
  });

  it("leaves out a source taken out while checked: not among the taken ones either", () => {
    const lines = build({
      shoppingItems: [
        caperState(monday, {
          checked: true,
          checkedAt: T("09:00"),
          ...taken,
        }),
      ],
    });
    expect(labels(lines)).toEqual(["Gratin"]);
  });

  it("keeps the other sources of a grouped line, and their own moment", () => {
    const version = (row: MealDish, created: number): MealDish => ({
      ...row,
      createdAt: T("08:00"),
      updatedAt: T("08:00"),
      serverVersion: created + 1,
      createdVersion: created,
    });
    // Planned in this order: Monday's capers, the gratin, Tuesday's capers.
    const mealDishes = [
      version(monday, 1),
      version(gratinMonday, 2),
      version(tuesday, 3),
    ];
    const rankOf = (lines: ShoppingLine[], label: string) =>
      lines.find((line) => line.label === label)!.addedRank;

    const all = build({ mealDishes });
    expect(rankOf(all, "Câpres")).toBeLessThan(rankOf(all, "Gratin"));

    const lines = build({
      mealDishes,
      shoppingItems: [caperState(monday, taken)],
    });
    const line = lines.find((item) => item.label === "Câpres")!;
    expect(line.sources).toEqual([
      expect.objectContaining({ kind: "planned", mealDishId: tuesday.id }),
    ]);
    // The source taken out counts no more for when the line was added.
    expect(rankOf(lines, "Câpres")).toBeGreaterThan(rankOf(lines, "Gratin"));
  });

  it("comes back to buy with the same dish planned in another meal", () => {
    const lines = build({
      mealDishes: [monday, tuesday, gratinMonday],
      shoppingItems: [caperState(monday, taken)],
    });
    expect(lines.find((item) => item.label === "Câpres")).toMatchObject({
      checked: false,
      notUrgent: false,
    });
  });

  it("comes back to buy with the same label typed by hand", () => {
    const lines = build({
      shoppingItems: [caperState(monday, taken), manual("câpres")],
    });
    const line = lines.find(
      (item) => item.labelKey === normalizeLabel("Câpres"),
    )!;
    expect(line.sources.map((source) => source.kind)).toEqual(["manual"]);
  });

  it("stays out when the same meal plans the dish again (the same row)", () => {
    // Taken out of the meal then planned again: `mealDishId` is fixed by the
    // meal and the dish, the state is the same.
    const lines = build({
      mealDishes: [{ ...monday, deletedAt: null }, gratinMonday],
      shoppingItems: [caperState(monday, taken)],
    });
    expect(labels(lines)).toEqual(["Gratin"]);
  });

  it("counts for nothing but itself: a manual item is deleted, never marked", () => {
    // A mark on a manual item is never written; read, it changes nothing.
    expect(labels(listOf([manual("Moutarde", taken)]))).toEqual(["Moutarde"]);
  });
});
