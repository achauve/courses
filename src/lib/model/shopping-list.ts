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
 * in it (`shoppingPlaces`). Ticket #158: the labels without one come after,
 * in the order they were added to the list (`compareAdded`). Ticket #159:
 * an article of the menu taken out of the list is marked on its state, and
 * left out (`isRemoved`); the menu is not touched. Ticket #275: a dish of a
 * meal may be shown in place of one merged into it; the articles they share
 * keep their state (`joinStates`).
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
import { isSameArticle } from "./merged-dishes";
import {
  isLiveOriginal,
  type Dataset,
  type DishIngredient,
  type MealDish,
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
   * comes after the placed ones, in the order of addition.
   */
  position: number | null;
  /**
   * When the line was added to the list, as a rank among all the sources of
   * the list (`compareAdded`): that of its oldest source still to buy, or of
   * its oldest source for a line checked (ticket #158). A meal added later
   * does not move it; an article bought and asked for again goes to the end.
   */
  addedRank: number;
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
  // Optional too: without them, no line has a place (ticket #138).
  Partial<Pick<Dataset, "shoppingPlaces" | "shoppingOrders">> & {
    /**
     * Place in the queue of the device of the first pending mutation of each
     * row (`Snapshot.pending`): the order of creation of the rows not sent
     * yet (ticket #158). Without it, they come after the others, by label.
     */
    pendingOrder?: ReadonlyMap<string, number>;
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

/** When a gesture of a state was made, in ms; null: never. */
const timeOf = (time: string | null) =>
  time === null ? null : Date.parse(time);

/**
 * Whether an article of the menu is taken out of the list now (ticket #159):
 * set, and set strictly after the last check or uncheck and after the last
 * « pas urgent » taken or set. A later gesture on it — from a device of
 * before too — brings it back, in the state that gesture gives; at the same
 * millisecond, the purchase and « pas urgent » win. Null: never set; false:
 * put back by « Annuler ».
 */
export function isRemoved(
  state:
    | Pick<
        ShoppingItem | ShoppingDish,
        "checkedAt" | "notUrgentAt" | "removed" | "removedAt"
      >
    | undefined,
): boolean {
  if (state?.removed !== true) return false;
  const removedAt = timeOf(state.removedAt);
  if (removedAt === null) return false;
  return [state.checkedAt, state.notUrgentAt].every((time) => {
    const other = timeOf(time);
    return other === null || removedAt > other;
  });
}

/** The gestures of a state of the list, each with the column of its time. */
export const STATE_GESTURES = [
  ["checked", "checkedAt"],
  ["notUrgent", "notUrgentAt"],
  ["removed", "removedAt"],
] as const;

/**
 * The state of an article of a dish shown in place of another one (ticket
 * #275), from its own row, if any, and from those of the same article of the
 * other dishes this meal was written for: the latest of each gesture, and the
 * store of its own row, else one chosen by hand. Undefined: never touched.
 */
export function joinStates(
  own: ShoppingItem | undefined,
  others: readonly ShoppingItem[],
): ShoppingItem | undefined {
  const base =
    own ?? others.find((state) => state.storeOverridden) ?? others[0];
  if (base === undefined || others.length === 0) return base;
  const state = { ...base };
  for (const [mark, at] of STATE_GESTURES) {
    for (const other of others) {
      if ((timeOf(other[at]) ?? 0) <= (timeOf(state[at]) ?? 0)) continue;
      Object.assign(state, { [mark]: other[mark], [at]: other[at] });
    }
  }
  return state;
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
 * store last went back to the order of addition
 * (`shoppingOrders.resetAt`), or at the same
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

/** Compares two numbers, Infinity included. */
const compareNumbers = (a: number, b: number): number =>
  a < b ? -1 : a > b ? 1 : 0;

/** Compares two texts the same way on every device. */
const compareIds = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;

/**
 * When a source was added to the list (ticket #158), from the row that
 * brought it: the article typed by hand, or the dish planned in the meal for
 * an ingredient and for a dish without ingredient.
 */
export interface AddedMoment {
  /**
   * 0: synchronised before the order of creation was kept (migration
   * `0017`); 1: synchronised since; 2: not sent yet.
   */
  tier: 0 | 1 | 2;
  /**
   * Within its tier: `createdAt` (0), `createdVersion` (1), the place in the
   * queue of the device (2, Infinity if unknown).
   */
  at: number;
  /** Place of the ingredient in the sheet of its dish; 0 for the others. */
  position: number;
  label: string;
  /** The identifier of the state of the source: unique in the list. */
  id: string;
}

/** The tier and time of a row, as `AddedMoment` holds them. */
export function rowMoment(
  row: Pick<MealDish | ShoppingItem, "id" | "createdAt" | "createdVersion">,
  pendingOrder: ReadonlyMap<string, number> | undefined,
): Pick<AddedMoment, "tier" | "at"> {
  if (row.createdAt === null) {
    return { tier: 2, at: pendingOrder?.get(row.id) ?? Infinity };
  }
  if (row.createdVersion == null) {
    return { tier: 0, at: Date.parse(row.createdAt) };
  }
  return { tier: 1, at: row.createdVersion };
}

/**
 * Order of addition to the list (ticket #158): the rows synchronised before
 * the order of creation was kept, by `createdAt`; then those since, by
 * `createdVersion`, which follows the queue of each device and the order of
 * the pushes; then those not sent yet, in the order of the queue. Then the
 * place in the sheet of the dish, the label and the identifier: the same
 * order on every device, to the end.
 */
export function compareAdded(a: AddedMoment, b: AddedMoment): number {
  return (
    a.tier - b.tier ||
    compareNumbers(a.at, b.at) ||
    compareNumbers(a.position, b.position) ||
    a.label.localeCompare(b.label, "fr") ||
    compareIds(a.id, b.id)
  );
}

/**
 * Order of the lines: the placed ones by their place, then the others in
 * the order of addition (`addedRank`). Within a store it is the order shown;
 * lines of different stores are only ever shown apart.
 */
export function compareLines(
  a: Pick<ShoppingLine, "key" | "label" | "position" | "addedRank">,
  b: Pick<ShoppingLine, "key" | "label" | "position" | "addedRank">,
): number {
  if (a.position !== null && b.position === null) return -1;
  if (a.position === null && b.position !== null) return 1;
  return (
    compareNumbers(a.position ?? 0, b.position ?? 0) ||
    compareNumbers(a.addedRank, b.addedRank) ||
    a.label.localeCompare(b.label, "fr") ||
    compareIds(a.key, b.key)
  );
}

/** Key of the line of a label in a store: identical ones share one line. */
export const lineKey = (label: string, storeId: string | null) =>
  `${storeId ?? "no-store"}|${normalizeLabel(label)}`;

/**
 * Builds the shopping list of the window of `length` days starting at `from`.
 * A planned dish without any live ingredient is a line of its own name, in
 * its usual store unless moved (`dishLineStore`). Identical labels in the
 * same store are merged into
 * one line that lists the dishes concerned, whatever they come from. Deleted
 * rows and conflict copies of ingredients are left out (ADR 0001, § 9).
 * `mealDishes` are the dishes the meals show (`shownMealDishes`).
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

  // By meal, each with its ingredient: for a dish shown in place of another.
  const ingredientById = new Map(
    data.dishIngredients.map((ingredient) => [ingredient.id, ingredient]),
  );
  const statesOfMeal = new Map<
    string,
    { ingredient: DishIngredient; state: ShoppingItem }[]
  >();
  for (const state of plannedStates.values()) {
    const ingredient = ingredientById.get(state.dishIngredientId!);
    if (ingredient === undefined) continue;
    const states = statesOfMeal.get(state.mealDishId!) ?? [];
    states.push({ ingredient, state });
    statesOfMeal.set(state.mealDishId!, states);
  }

  const dishStates = new Map<string, ShoppingDish>(
    (data.shoppingDishes ?? [])
      .filter(isLiveOriginal)
      .map((state) => [state.id, state]),
  );

  const lines = new Map<string, ShoppingLine>();
  const moments = new Map<ShoppingLineSource, AddedMoment>();
  const addSource = (
    key: string,
    label: string,
    storeId: string | null,
    conflictOf: string | null,
    source: ShoppingLineSource,
    moment: AddedMoment,
  ) => {
    const line = lines.get(key) ?? {
      key,
      label,
      storeId,
      checked: true,
      notUrgent: false,
      labelKey: normalizeLabel(label),
      position: null,
      addedRank: Infinity,
      conflictOf,
      sources: [],
    };
    line.sources.push(source);
    moments.set(source, moment);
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
      // Taken out of the list for this meal: the menu keeps it.
      if (isRemoved(state)) continue;
      const moment = rowMoment(mealDish, data.pendingOrder);
      const storeId = dishLineStore(
        state,
        dishStores.get(mealDish.dishId) ?? null,
        data.defaultStoreId ?? null,
      );
      addSource(
        lineKey(dishName, storeId),
        dishName,
        storeId,
        null,
        {
          kind: "dish",
          itemId,
          mealDishId: mealDish.id,
          dishId: mealDish.dishId,
          dishName,
          date: mealDish.date,
          slot: mealDish.slot,
          checked: state?.checked ?? false,
          notUrgent: isNotUrgent(state),
        },
        { ...moment, position: 0, label: dishName, id: itemId },
      );
      continue;
    }
    // The ingredients of a dish come when it is planned, in the order of its
    // sheet; one added to the sheet later takes its place among them.
    const moment = rowMoment(mealDish, data.pendingOrder);
    for (const ingredient of ingredients) {
      const itemId = plannedShoppingItemId(mealDish.id, ingredient.id);
      const state = joinStates(
        plannedStates.get(itemId),
        (statesOfMeal.get(mealDish.id) ?? [])
          .filter((other) => isSameArticle(ingredient, other.ingredient))
          .map((other) => other.state),
      );
      if (isRemoved(state)) continue;
      const storeId = state?.storeOverridden
        ? state.storeId
        : ingredient.defaultStoreId;
      addSource(
        lineKey(ingredient.label, storeId),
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
        {
          ...moment,
          position: ingredient.position,
          label: ingredient.label,
          id: itemId,
        },
      );
    }
  }

  for (const item of items) {
    if (item.kind !== "manual" || item.label === null) continue;
    // A conflict copy stays on a line of its own until the household sorts it.
    const key =
      item.conflictOf === null
        ? lineKey(item.label, item.storeId)
        : `conflict|${item.id}`;
    addSource(
      key,
      item.label,
      item.storeId,
      item.conflictOf,
      {
        kind: "manual",
        itemId: item.id,
        checked: item.checked,
        notUrgent: isNotUrgent(item),
      },
      {
        ...rowMoment(item, data.pendingOrder),
        position: 0,
        label: item.label,
        id: item.id,
      },
    );
  }

  const ranks = new Map(
    [...moments.entries()]
      .sort(([, a], [, b]) => compareAdded(a, b))
      .map(([source], rank) => [source, rank]),
  );

  for (const line of lines.values()) {
    const toBuy = line.sources.filter((source) => !source.checked);
    line.notUrgent = !line.checked && isLineNotUrgent(toBuy);
    // A line to buy is as old as its oldest source still to buy: an article
    // bought, then asked for again, goes to the end (ticket #158).
    line.addedRank = Math.min(
      ...(line.checked ? line.sources : toBuy).map((source) =>
        ranks.get(source)!,
      ),
    );
    // A copy kept aside after a conflict shows by its label, at the place
    // of that label.
    line.position = placeOf(
      places.get(shoppingPlaceId(line.storeId, line.labelKey)),
      orders.get(shoppingOrderId(line.storeId)),
    );
  }
  return [...lines.values()].sort(compareLines);
}
