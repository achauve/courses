/**
 * The shopping list is computed, not stored: it is the set of ingredients of
 * the dishes planned in the rolling window, plus the manual items. Only what
 * the household does in the list is stored (`shoppingItems` rows): checked
 * state, moves to another store and manual items.
 */
import { WEEK_LENGTH, isInWindow, type CivilDate } from "./dates";
import { plannedShoppingItemId, type MealSlot } from "./ids";
import { normalizeLabel } from "./labels";
import {
  isLiveOriginal,
  type Dataset,
  type DishIngredient,
  type ShoppingItem,
} from "./schema";

export type ShoppingLineSource =
  | {
      kind: "planned";
      /** Identifier of the `shoppingItems` row holding the state, existing or not. */
      itemId: string;
      mealDishId: string;
      dishIngredientId: string;
      dishId: string;
      dishName: string;
      date: CivilDate;
      slot: MealSlot;
      checked: boolean;
    }
  | { kind: "manual"; itemId: string; checked: boolean };

/** One line of the list: a label in a store, with everything it comes from. */
export interface ShoppingLine {
  key: string;
  label: string;
  /** Null when the line belongs to no store. */
  storeId: string | null;
  /** True when every source is checked. */
  checked: boolean;
  /** Set for a manual item kept aside after a conflict: it is never merged. */
  conflictOf: string | null;
  sources: ShoppingLineSource[];
}

export type ShoppingListInput = Pick<
  Dataset,
  "dishes" | "dishIngredients" | "mealDishes" | "shoppingItems"
>;

/**
 * Builds the shopping list of the window of `length` days starting at `from`.
 * Identical labels in the same store are merged into one line that lists the
 * dishes concerned. Deleted rows and conflict copies of ingredients are left
 * out (ADR 0001, § 9).
 */
export function buildShoppingList(
  data: ShoppingListInput,
  from: CivilDate,
  length = WEEK_LENGTH,
): ShoppingLine[] {
  const dishNames = new Map(data.dishes.map((dish) => [dish.id, dish.name]));

  const ingredientsByDish = new Map<string, DishIngredient[]>();
  for (const ingredient of data.dishIngredients.filter(isLiveOriginal)) {
    const list = ingredientsByDish.get(ingredient.dishId) ?? [];
    list.push(ingredient);
    ingredientsByDish.set(ingredient.dishId, list);
  }
  for (const list of ingredientsByDish.values()) {
    list.sort((a, b) => a.position - b.position);
  }

  const items = data.shoppingItems.filter((item) => item.deletedAt === null);
  const plannedStates = new Map<string, ShoppingItem>(
    items
      .filter((item) => item.kind === "planned" && item.conflictOf === null)
      .map((item) => [item.id, item]),
  );

  const lines = new Map<string, ShoppingLine>();
  const addSource = (
    key: string,
    label: string,
    storeId: string | null,
    conflictOf: string | null,
    source: ShoppingLineSource,
  ) => {
    const line = lines.get(key) ?? {
      key,
      label,
      storeId,
      checked: true,
      conflictOf,
      sources: [],
    };
    line.sources.push(source);
    line.checked = line.checked && source.checked;
    lines.set(key, line);
  };
  const mergeKey = (label: string, storeId: string | null) =>
    `${storeId ?? "no-store"}|${normalizeLabel(label)}`;

  const plannedDishes = data.mealDishes
    .filter(
      (mealDish) =>
        isLiveOriginal(mealDish) && isInWindow(mealDish.date, from, length),
    )
    .sort((a, b) =>
      `${a.date}${a.slot === "lunch" ? 0 : 1}`.localeCompare(
        `${b.date}${b.slot === "lunch" ? 0 : 1}`,
      ),
    );

  for (const mealDish of plannedDishes) {
    const dishName = dishNames.get(mealDish.dishId);
    if (dishName === undefined) continue;
    for (const ingredient of ingredientsByDish.get(mealDish.dishId) ?? []) {
      const itemId = plannedShoppingItemId(mealDish.id, ingredient.id);
      const state = plannedStates.get(itemId);
      const storeId = state?.storeOverridden
        ? state.storeId
        : ingredient.defaultStoreId;
      addSource(
        mergeKey(ingredient.label, storeId),
        ingredient.label,
        storeId,
        null,
        {
          kind: "planned",
          itemId,
          mealDishId: mealDish.id,
          dishIngredientId: ingredient.id,
          dishId: mealDish.dishId,
          dishName,
          date: mealDish.date,
          slot: mealDish.slot,
          checked: state?.checked ?? false,
        },
      );
    }
  }

  for (const item of items) {
    if (item.kind !== "manual" || item.label === null) continue;
    // A conflict copy stays on a line of its own until the household sorts it.
    const key =
      item.conflictOf === null
        ? mergeKey(item.label, item.storeId)
        : `conflict|${item.id}`;
    addSource(key, item.label, item.storeId, item.conflictOf, {
      kind: "manual",
      itemId: item.id,
      checked: item.checked,
    });
  }

  return [...lines.values()].sort((a, b) =>
    a.label.localeCompare(b.label, "fr"),
  );
}
