/**
 * The shopping list is computed, not stored: it is the set of ingredients of
 * the dishes planned in the rolling window, the planned dishes that have no
 * ingredient (under their own name, ticket #91), plus the manual items. Only
 * what the household does in the list is stored: checked state and moves to
 * another store (`shoppingItems` rows for an ingredient, `shoppingDishes`
 * rows for a dish without ingredient), and manual items.
 *
 * Ticket #138: « pas urgent » is set on those same states, for this list
 * only (`isNotUrgent`), and the order of a store is the place of each label
 * in it (`shoppingPlaces`), from A to Z for the labels without one.
 */
import { WEEK_LENGTH, isInWindow, type CivilDate } from "./dates";
import {
  plannedShoppingItemId,
  shoppingDishId,
  shoppingOrderId,
  shoppingPlaceId,
  type MealSlot,
} from "./ids";
import { normalizeLabel } from "./labels";
import {
  isLiveOriginal,
  type Dataset,
  type DishIngredient,
  type ShoppingDish,
  type ShoppingItem,
  type ShoppingOrder,
  type ShoppingPlace,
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
      /** « Pas urgent », and not bought since (`isNotUrgent`). */
      notUrgent: boolean;
    }
  | {
      /** A planned dish without ingredient: the line is the dish itself. */
      kind: "dish";
      /** Identifier of the `shoppingDishes` row holding the state, existing or not. */
      itemId: string;
      mealDishId: string;
      dishId: string;
      dishName: string;
      date: CivilDate;
      slot: MealSlot;
      checked: boolean;
      notUrgent: boolean;
    }
  | { kind: "manual"; itemId: string; checked: boolean; notUrgent: boolean };

/** One line of the list: a label in a store, with everything it comes from. */
export interface ShoppingLine {
  key: string;
  label: string;
  /** Null when the line belongs to no store. */
  storeId: string | null;
  /** True when every source is checked. */
  checked: boolean;
  /**
   * Not checked, and « pas urgent » (`isLineNotUrgent`): it waits at the
   * bottom of its store (ticket #138).
   */
  notUrgent: boolean;
  /** `normalizeLabel` of the label: how its place in the store is known. */
  labelKey: string;
  /**
   * Its place in the store, chosen by hand (`placeOf`); null: none, the line
   * comes after the placed ones, from A to Z.
   */
  position: number | null;
  /** Set for a manual item kept aside after a conflict: it is never merged. */
  conflictOf: string | null;
  sources: ShoppingLineSource[];
}

export type ShoppingListInput = Pick<
  Dataset,
  "dishes" | "dishIngredients" | "mealDishes" | "shoppingItems"
> &
  // Optional: a caller that knows nothing of the dishes without ingredient
  // gets them with no state.
  Partial<Pick<Dataset, "shoppingDishes">> &
  // Optional too: without them, every store is from A to Z (ticket #138).
  Partial<Pick<Dataset, "shoppingPlaces" | "shoppingOrders">> & {
    /**
     * Where the dishes without ingredient go when not moved and without a
     * store of their own (ticket #101): the default store of the household,
     * if it is still there; none by default. The store of a dish
     * (`dishes.defaultStoreId`) counts only while it is there too: the
     * caller gives it as null otherwise.
     */
    defaultStoreId?: string | null;
  };

/**
 * Usual store of a dish without ingredient: its own (ticket #124), or else
 * the default store of the household (ticket #101), or else none. Both are
 * given only while their store is there.
 */
export const dishUsualStore = (
  dishStoreId: string | null,
  defaultStoreId: string | null,
): string | null => dishStoreId ?? defaultStoreId;

/**
 * Store of a planned dish without ingredient, in this order: where this
 * occurrence was put by hand, « Sans magasin » included; else the store of
 * the dish; else the default store of the household; else none. A line
 * moved by a device of before has its store and not the mark: its store is
 * enough.
 */
export function dishLineStore(
  state: Pick<ShoppingDish, "storeId" | "storeOverridden"> | undefined,
  dishStoreId: string | null,
  defaultStoreId: string | null,
): string | null {
  if (state?.storeId != null) return state.storeId;
  if (state?.storeOverridden === true) return null;
  return dishUsualStore(dishStoreId, defaultStoreId);
}

/**
 * Whether a state of the list is « pas urgent » now: set, and set after the
 * last check or uncheck. It so falls at the purchase without a write, also
 * when a device of before checks; unchecked later, the article is to buy
 * again. Null: never set.
 */
export function isNotUrgent(
  state:
    | Pick<
        ShoppingItem | ShoppingDish,
        "checkedAt" | "notUrgent" | "notUrgentAt"
      >
    | undefined,
): boolean {
  if (state?.notUrgent !== true) return false;
  if (state.checkedAt === null) return true;
  return (
    state.notUrgentAt !== null &&
    Date.parse(state.notUrgentAt) > Date.parse(state.checkedAt)
  );
}

/**
 * Whether a line is « pas urgent », from its sources still to buy: only if
 * all of them are (ticket #138, decision 9 of the client). A source that
 * joins a line « pas urgent » — a meal added that asks for the article
 * again, an article moved where the label is already to buy — brings it
 * back to buy.
 */
export function isLineNotUrgent(
  toBuy: readonly Pick<ShoppingLineSource, "notUrgent">[],
): boolean {
  return toBuy.length > 0 && toBuy.every((source) => source.notUrgent);
}

/**
 * The place of a label in a store, if it still counts: chosen after the
 * store last went back to A to Z (`shoppingOrders.resetAt`), or at the same
 * time, which only the clock of the server can make (going back, then
 * arranging, sent from a device whose clock is ahead).
 */
export function placeOf(
  place: ShoppingPlace | undefined,
  order: ShoppingOrder | undefined,
): number | null {
  if (place === undefined || !isLiveOriginal(place)) return null;
  if (place.position === null) return null;
  const resetAt =
    order !== undefined && isLiveOriginal(order) ? order.resetAt : null;
  if (resetAt === null) return place.position;
  if (place.positionChosenAt === null) return null;
  return Date.parse(place.positionChosenAt) >= Date.parse(resetAt)
    ? place.position
    : null;
}

/**
 * Order of the lines: the placed ones by their place, then the others from
 * A to Z. Within a store it is the order shown; lines of different stores
 * are only ever shown apart.
 */
export function compareLines(
  a: Pick<ShoppingLine, "label" | "position">,
  b: Pick<ShoppingLine, "label" | "position">,
): number {
  if (a.position !== null && b.position !== null) {
    return a.position - b.position || a.label.localeCompare(b.label, "fr");
  }
  if (a.position !== null) return -1;
  if (b.position !== null) return 1;
  return a.label.localeCompare(b.label, "fr");
}

/**
 * Builds the shopping list of the window of `length` days starting at `from`.
 * A planned dish without any live ingredient is a line of its own name, in
 * its usual store unless moved (`dishLineStore`). Identical labels in the
 * same store are merged into
 * one line that lists the dishes concerned, whatever they come from. Deleted
 * rows and conflict copies of ingredients are left out (ADR 0001, § 9).
 */
export function buildShoppingList(
  data: ShoppingListInput,
  from: CivilDate,
  length = WEEK_LENGTH,
): ShoppingLine[] {
  const dishNames = new Map(data.dishes.map((dish) => [dish.id, dish.name]));
  const dishStores = new Map(
    data.dishes.map((dish) => [dish.id, dish.defaultStoreId]),
  );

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

  const dishStates = new Map<string, ShoppingDish>(
    (data.shoppingDishes ?? [])
      .filter(isLiveOriginal)
      .map((state) => [state.id, state]),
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
      notUrgent: false,
      labelKey: normalizeLabel(label),
      position: null,
      conflictOf,
      sources: [],
    };
    line.sources.push(source);
    line.checked = line.checked && source.checked;
    lines.set(key, line);
  };
  const places = new Map(
    (data.shoppingPlaces ?? [])
      .filter(isLiveOriginal)
      .map((place) => [place.id, place]),
  );
  const orders = new Map(
    (data.shoppingOrders ?? [])
      .filter(isLiveOriginal)
      .map((order) => [order.id, order]),
  );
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
    const ingredients = ingredientsByDish.get(mealDish.dishId) ?? [];
    if (ingredients.length === 0) {
      // Nothing to buy for it but the dish itself.
      const itemId = shoppingDishId(mealDish.id);
      const state = dishStates.get(itemId);
      const storeId = dishLineStore(
        state,
        dishStores.get(mealDish.dishId) ?? null,
        data.defaultStoreId ?? null,
      );
      addSource(mergeKey(dishName, storeId), dishName, storeId, null, {
        kind: "dish",
        itemId,
        mealDishId: mealDish.id,
        dishId: mealDish.dishId,
        dishName,
        date: mealDish.date,
        slot: mealDish.slot,
        checked: state?.checked ?? false,
        notUrgent: isNotUrgent(state),
      });
      continue;
    }
    for (const ingredient of ingredients) {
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
          notUrgent: isNotUrgent(state),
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
      notUrgent: isNotUrgent(item),
    });
  }

  for (const line of lines.values()) {
    line.notUrgent =
      !line.checked &&
      isLineNotUrgent(line.sources.filter((source) => !source.checked));
    // A copy kept aside after a conflict shows by its label, at the place
    // of that label.
    line.position = placeOf(
      places.get(shoppingPlaceId(line.storeId, line.labelKey)),
      orders.get(shoppingOrderId(line.storeId)),
    );
  }
  return [...lines.values()].sort(compareLines);
}
