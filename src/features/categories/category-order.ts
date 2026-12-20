import type { Category } from "@/lib/local-db/hooks";
import { INITIAL_CATEGORIES } from "@/lib/model/initial-data";

const INITIAL_RANK = new Map(
  INITIAL_CATEGORIES.map((category, index) => [category.id, index]),
);

const collator = new Intl.Collator("fr", {
  sensitivity: "base",
  numeric: true,
});

/**
 * Display order of categories, as in the mockups: the four the household
 * started with, from the quickest to the coldest (Rapide, Normal, Long,
 * Froid), then the ones it created, by name. A conflict copy comes right
 * after its original.
 */
export function orderCategories<T extends Category>(
  categories: readonly T[],
): T[] {
  const byId = new Map(categories.map((category) => [category.id, category]));
  const keyed = categories.map((category) => {
    const original =
      category.conflictOf === null
        ? category
        : (byId.get(category.conflictOf) ?? category);
    return {
      category,
      original,
      rank: INITIAL_RANK.get(original.id) ?? INITIAL_RANK.size,
    };
  });
  keyed.sort(
    (a, b) =>
      a.rank - b.rank ||
      collator.compare(a.original.label, b.original.label) ||
      a.original.id.localeCompare(b.original.id) ||
      Number(a.category !== a.original) - Number(b.category !== b.original),
  );
  return keyed.map((item) => item.category);
}
