/**
 * The cleanup filters of the table mode (ticket #108): « Sans catégorie »,
 * « Sans ingrédient », « Jamais planifié » and « Noms proches ». One at a
 * time, over what the search and the other filters leave; each tells how many
 * dishes it would keep.
 */
import { resultCountLabel } from "./dish-text";
import { similarNameGroups, type SimilarNameGroup } from "./similar-names";

export const CLEANUP_FILTERS = [
  "noCategory",
  "noIngredient",
  "neverPlanned",
  "similarNames",
] as const;

export type CleanupFilter = (typeof CLEANUP_FILTERS)[number];

export const CLEANUP_FILTER_LABELS: Record<CleanupFilter, string> = {
  noCategory: "Sans catégorie",
  noIngredient: "Sans ingrédient",
  neverPlanned: "Jamais planifié",
  similarNames: "Noms proches",
};

/** What the filters read of a dish. */
export interface CleanupDish {
  id: string;
  name: string;
  categories: readonly unknown[];
  ingredients: readonly unknown[];
}

export interface CleanupContext {
  /**
   * The number of meals of a dish, past and planned: the « Repas » column of
   * the table (ticket #105), not computed a second time here.
   */
  mealCount: (dishId: string) => number;
}

export interface CleanupResult<T> {
  /** How many dishes each filter keeps among `dishes`. */
  counts: Record<CleanupFilter, number>;
  /**
   * The dishes the chosen filter keeps, in the order of `dishes`; for
   * « Noms proches », group after group. All of `dishes` without a filter.
   */
  dishes: T[];
  /** The groups of « Noms proches » when it is the chosen filter. */
  groups: SimilarNameGroup<T>[] | null;
}

function keeps(
  filter: Exclude<CleanupFilter, "similarNames">,
  dish: CleanupDish,
  context: CleanupContext,
): boolean {
  switch (filter) {
    case "noCategory":
      return dish.categories.length === 0;
    case "noIngredient":
      return dish.ingredients.length === 0;
    case "neverPlanned":
      return context.mealCount(dish.id) === 0;
  }
}

/**
 * The counts of the four filters and the result of the chosen one over
 * `dishes`, the dishes the search and the other filters leave.
 */
export function applyCleanupFilter<T extends CleanupDish>(
  dishes: readonly T[],
  filter: CleanupFilter | null,
  context: CleanupContext,
): CleanupResult<T> {
  const groups = similarNameGroups(dishes);
  const kept = {
    noCategory: dishes.filter((dish) => keeps("noCategory", dish, context)),
    noIngredient: dishes.filter((dish) => keeps("noIngredient", dish, context)),
    neverPlanned: dishes.filter((dish) => keeps("neverPlanned", dish, context)),
    similarNames: groups.flatMap((group) => group.dishes),
  };
  return {
    counts: {
      noCategory: kept.noCategory.length,
      noIngredient: kept.noIngredient.length,
      neverPlanned: kept.neverPlanned.length,
      similarNames: kept.similarNames.length,
    },
    dishes: filter === null ? [...dishes] : kept[filter],
    groups: filter === "similarNames" ? groups : null,
  };
}

/**
 * What an empty filter says. `narrowed` when a search or another filter is
 * on: the sentence then speaks of the dishes found, not of all of them.
 */
export function cleanupEmptyText(
  filter: CleanupFilter,
  narrowed: boolean,
): string {
  const dishes = narrowed ? "Tous les plats trouvés" : "Tous vos plats";
  switch (filter) {
    case "noCategory":
      return `${dishes} ont au moins une catégorie.`;
    case "noIngredient":
      return `${dishes} ont au moins un ingrédient.`;
    case "neverPlanned":
      return `${dishes} ont déjà été prévus dans un repas.`;
    case "similarNames":
      return narrowed
        ? "Aucun des plats trouvés n’a un nom proche d’un autre."
        : "Aucun de vos plats n’a un nom proche d’un autre.";
  }
}

/** « Noms proches de « Gratin dauphinois » », over a group. */
export function similarGroupTitle(group: { title: string }): string {
  return `Noms proches de « ${group.title} »`;
}

/** « 2 plats sur 15 · Sans ingrédient »: the result line of a filter. */
export function cleanupResultLabel(
  shown: number,
  total: number,
  filter: CleanupFilter,
): string {
  return `${resultCountLabel(shown, total)} · ${CLEANUP_FILTER_LABELS[filter]}`;
}
