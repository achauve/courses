/**
 * Dishes merged into another one (ticket #275).
 *
 * A merged dish is a deleted dish that names the one kept (`mergedInto`). Its
 * rows in the meals are never rewritten: they are read as rows of the dish
 * kept. This module is the only place that says which dish a row of a meal
 * shows; `meal-reads.test.ts` checks that every read of the meals goes
 * through it.
 */
import { normalizeLabel } from "./labels";
import {
  isLiveOriginal,
  type Dish,
  type DishIngredient,
  type MealDish,
} from "./schema";

type MergeableDish = Pick<Dish, "id" | "deletedAt" | "mergedInto">;

/** Gives the dish shown for a dish: itself, unless it was merged. */
export type ShownDish = (dishId: string) => string;

/**
 * Follows the merges from a dish to the one its meals show, however many
 * there are. Only a deleted dish is followed: one brought back shows itself.
 *
 * Two dishes merged into each other, each on its device, lead nowhere: the
 * meals then show the dish they were written for, deleted. A dish this device
 * has not received yet stops the search at the last one it knows.
 */
export function shownDishOf(dishes: Iterable<MergeableDish>): ShownDish {
  const merged = new Map<string, string>();
  const known = new Set<string>();
  for (const { id, deletedAt, mergedInto } of dishes) {
    known.add(id);
    if (deletedAt !== null && mergedInto !== null) merged.set(id, mergedInto);
  }
  return (dishId) => {
    if (!merged.has(dishId)) return dishId;
    const seen = new Set([dishId]);
    let shown = dishId;
    for (;;) {
      const next = merged.get(shown);
      if (next === undefined || !known.has(next)) return shown;
      if (seen.has(next)) return dishId;
      seen.add(next);
      shown = next;
    }
  };
}

/**
 * The dish that would take the meals of a dish if it was deleted now; null
 * if none would. For a merge that met a change of the other device: the dish
 * is back, and the household sorts it.
 */
export function replacementOf(
  dishes: readonly MergeableDish[],
  dish: MergeableDish,
): string | null {
  const deleted = { ...dish, deletedAt: dish.deletedAt ?? "" };
  const shown = shownDishOf([
    ...dishes.filter(({ id }) => id !== dish.id),
    deleted,
  ])(dish.id);
  return shown === dish.id ? null : shown;
}

/**
 * The dishes of the meals as they are shown: the live rows, each with the
 * dish it shows as its `dishId`. The identifier stays that of the row, which
 * the state of its articles in the shopping list hangs from.
 *
 * A meal that holds a dish and one merged into it shows it once, through its
 * own row; without one, through the row of the lowest identifier, the same on
 * every device. Versions set aside in a conflict are all given.
 */
export function shownMealDishes({
  dishes,
  mealDishes,
}: {
  dishes: readonly MergeableDish[];
  mealDishes: readonly MealDish[];
}): MealDish[] {
  const shownDish = shownDishOf(dishes);
  /** The row chosen for a dish of a meal, as it is stored. */
  const chosen = new Map<string, MealDish>();
  const keyOf = (row: MealDish) =>
    `${row.date} ${row.slot} ${shownDish(row.dishId)}`;
  const isOwn = (row: MealDish) => shownDish(row.dishId) === row.dishId;
  const live = mealDishes.filter((row) => row.deletedAt === null);
  for (const row of live) {
    if (row.conflictOf !== null) continue;
    const other = chosen.get(keyOf(row));
    if (
      other === undefined ||
      (isOwn(row) ? !isOwn(other) : !isOwn(other) && row.id < other.id)
    ) {
      chosen.set(keyOf(row), row);
    }
  }
  return live.flatMap((row) => {
    if (row.conflictOf === null && chosen.get(keyOf(row)) !== row) return [];
    return isOwn(row) ? [row] : [{ ...row, dishId: shownDish(row.dishId) }];
  });
}

/**
 * Whether an ingredient is the same article as one of another dish: what was
 * done on it in the list of a meal counts for the dish that meal shows now.
 */
export function isSameArticle(
  ingredient: Pick<DishIngredient, "dishId" | "label">,
  other: DishIngredient,
): boolean {
  return (
    other.dishId !== ingredient.dishId &&
    isLiveOriginal(other) &&
    normalizeLabel(other.label) === normalizeLabel(ingredient.label)
  );
}
