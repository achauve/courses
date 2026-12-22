/** Wording of the categories screen, kept apart from the components. */
import type { CategoryView } from "@/lib/local-db/hooks";
import { normalizeLabel } from "@/lib/model/labels";
import { quoted } from "@/lib/quote";

/** "Aucun plat", "1 plat", "4 plats": the dishes that carry a category. */
export function carriedByLabel(count: number): string {
  if (count === 0) return "Aucun plat";
  return count === 1 ? "1 plat" : `${count} plats`;
}

export function deletionTitle(label: string): string {
  return `Supprimer la catégorie ${quoted(label)} ?`;
}

/** What deleting a category entails: never the deletion of a dish. */
export function deletionText(dishCount: number): string {
  if (dishCount === 0) {
    return "Aucun plat ne la porte pour l’instant.";
  }
  if (dishCount === 1) {
    return "Elle sera retirée du plat qui la porte. Le plat lui-même n’est pas supprimé.";
  }
  return `Elle sera retirée des ${dishCount} plats qui la portent. Les plats eux-mêmes ne sont pas supprimés.`;
}

export const NAME_MISSING = "Donnez un nom à la catégorie.";
export const NAME_TAKEN = "Cette catégorie existe déjà.";

/**
 * What prevents `label` from naming a category: empty, or the name of
 * another one (case and spaces aside). `null` when it is fine.
 */
export function categoryLabelError(
  label: string,
  categories: readonly CategoryView[],
  /** The category being renamed, which may keep its name. */
  ownId?: string,
): string | null {
  const key = normalizeLabel(label);
  if (key === "") return NAME_MISSING;
  const taken = categories.some(
    (category) =>
      category.id !== ownId && normalizeLabel(category.label) === key,
  );
  return taken ? NAME_TAKEN : null;
}
