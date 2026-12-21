/**
 * Order of the table of dishes: a column and a direction, chosen by a click
 * on its header. Pure functions.
 */
import { NO_MEAL_USE, type DishView, type MealUse } from "@/lib/local-db/hooks";
import { withCopiesAfterOriginals } from "@/lib/local-db/queries";
import { courseRank } from "@/lib/model/courses";
import { isRecipeUrl } from "@/lib/model/recipe-url";

/** The columns the table sorts on: every one of them. */
export type DishSortKey =
  | "name"
  | "course"
  | "categories"
  | "ingredients"
  | "recipe"
  | "meals"
  | "last";

/** The values of `aria-sort`. */
export type SortDirection = "ascending" | "descending";

export interface DishSort {
  key: DishSortKey;
  direction: SortDirection;
}

/** By name, from A to Z, as the list. */
export const DEFAULT_SORT: DishSort = { key: "name", direction: "ascending" };

/** A click on a header: that column from the start, or the other way round. */
export function nextSort(current: DishSort, key: DishSortKey): DishSort {
  if (current.key !== key) return { key, direction: "ascending" };
  return {
    key,
    direction: current.direction === "ascending" ? "descending" : "ascending",
  };
}

/** Accents and case aside, numbers in their order: as the list. */
const collator = new Intl.Collator("fr", {
  sensitivity: "base",
  numeric: true,
});

/** The site of a recipe link, without `www.`; null without a valid link. */
export function recipeHost(url: string | null): string | null {
  if (url === null || !isRecipeUrl(url)) return null;
  return new URL(url).hostname.replace(/^www\./, "");
}

/**
 * The date « Dernier » sorts on: the last past meal, else the planned one,
 * as shown. Null for « Jamais », the oldest of all.
 */
const shownDate = (use: MealUse) => use.lastDate ?? use.nextDate;

type Compare = (a: DishView, b: DishView) => number;

/** Comparisons from A to Z, or from the least to the most. */
function ascending(key: DishSortKey, uses: Map<string, MealUse>): Compare {
  const use = (dish: DishView) => uses.get(dish.id) ?? NO_MEAL_USE;
  switch (key) {
    case "name":
      return (a, b) => collator.compare(a.name, b.name);
    case "course":
      return (a, b) => courseRank(a.course) - courseRank(b.course);
    case "categories":
      // On the first category shown; the dishes without one come last.
      return (a, b) => {
        const first = (dish: DishView) => dish.categories[0]?.label;
        const [x, y] = [first(a), first(b)];
        if (x === undefined || y === undefined) {
          return (x === undefined ? 1 : 0) - (y === undefined ? 1 : 0);
        }
        return collator.compare(x, y);
      };
    case "ingredients":
      return (a, b) => a.ingredients.length - b.ingredients.length;
    case "recipe":
      // The dishes with a link first, by site.
      return (a, b) => {
        const [x, y] = [recipeHost(a.recipeUrl), recipeHost(b.recipeUrl)];
        if (x === null || y === null) {
          return (x === null ? 1 : 0) - (y === null ? 1 : 0);
        }
        return collator.compare(x, y);
      };
    case "meals":
      return (a, b) => use(a).count - use(b).count;
    case "last":
      return (a, b) =>
        (shownDate(use(a)) ?? "").localeCompare(shownDate(use(b)) ?? "");
  }
}

/**
 * The dishes in the order of `sort`, each conflict copy right after its
 * original whatever the order, as in the list: the two versions side by
 * side. Equal ones stay by name, from A to Z, whatever the direction, then
 * in the order given.
 */
export function sortDishes(
  dishes: readonly DishView[],
  uses: Map<string, MealUse>,
  sort: DishSort,
): DishView[] {
  const compare = ascending(sort.key, uses);
  const byName = ascending("name", uses);
  const sign = sort.direction === "ascending" ? 1 : -1;
  const given = new Map(dishes.map((dish, index) => [dish.id, index]));
  return withCopiesAfterOriginals(
    [...dishes],
    (a, b) =>
      sign * compare(a, b) ||
      byName(a, b) ||
      given.get(a.id)! - given.get(b.id)!,
  );
}
