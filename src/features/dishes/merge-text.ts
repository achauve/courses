/** Wording of the merge of two dishes (ticket #275). */
import type { DishView } from "@/lib/local-db/hooks";
import { quoted } from "@/lib/quote";

import { ingredientCountLabel } from "./dish-text";

export const MERGE_WITH_OTHER = "Fusionner avec un autre plat";
export const MERGE_FAILED = "La fusion n’a pas pu être enregistrée. Réessayez.";
export const MERGE_UNDO_FAILED =
  "La fusion n’a pas pu être annulée. Réessayez.";
export const MERGE_IMPOSSIBLE = `Rien n’a été fusionné : l’un des deux plats vient d’être supprimé, ou attend dans ${quoted("Conflits à trier")}.`;

/** Why « Fusionner » of the bar cannot be pressed; `null` when it can. */
export function mergeRefusal(
  dishes: readonly Pick<DishView, "conflictKind">[],
): string | null {
  if (dishes.length > 2) return "Deux plats au plus à la fois";
  if (dishes.some((dish) => dish.conflictKind !== null)) {
    return "Triez d’abord le conflit";
  }
  return null;
}

/** « Fusionner « Gratin dauphinois » avec… » */
export function mergePickerTitle(name: string): string {
  return `Fusionner ${quoted(name)} avec…`;
}

/** « Garder « Gratin » », a choice. */
export function keepLabel(name: string): string {
  return `Garder ${quoted(name)}`;
}

/** « 12 repas », « Aucun repas », under a dish to keep or to give up. */
export function mealCountLabel(count: number): string {
  return count === 0 ? "Aucun repas" : `${count} repas`;
}

/** « Fusionner « Gratin dauphinois » dans « Gratin » ? » */
export function mergeTitle(name: string, keptName: string): string {
  return `Fusionner ${quoted(name)} dans ${quoted(keptName)} ?`;
}

/** What the dish given up held, in words: « ses 3 ingrédients », … */
function givenUp(dish: DishView): string[] {
  const { ingredients, categories, recipeUrl, defaultStore } = dish;
  return [
    ingredients.length === 0
      ? null
      : ingredients.length === 1
        ? "son ingrédient"
        : `ses ${ingredientCountLabel(ingredients.length)}`,
    // Used only while the dish has no ingredient.
    ingredients.length === 0 && defaultStore !== null ? "son magasin" : null,
    categories.length === 0
      ? null
      : categories.length === 1
        ? "sa catégorie"
        : "ses catégories",
    recipeUrl === null ? null : "son lien de recette",
  ].filter((part) => part !== null);
}

/**
 * What a merge entails, a sentence or two for each: the dish kept, what is
 * given up with the other one, and the meals that change.
 */
export function mergeConsequences(
  dish: DishView,
  kept: DishView,
  meals: { total: number; upcoming: number },
): string[] {
  const parts = new Intl.ListFormat("fr-FR", { type: "conjunction" }).format(
    givenUp(dish),
  );
  const { total, upcoming } = meals;
  const shows = `${total === 1 ? "montrera" : "montreront"} ${quoted(kept.name)}`;
  const shopping = `la liste de courses demandera ce qu’il faut pour ${quoted(kept.name)}`;
  let moved: string;
  if (total === 0) moved = `${quoted(dish.name)} n’est dans aucun repas.`;
  else if (upcoming === 0) {
    moved = `${total} repas déjà ${total === 1 ? "passé" : "passés"} ${shows}.`;
  } else if (upcoming === total) {
    moved = `${total} repas à venir ${shows} : ${shopping}.`;
  } else {
    moved = `${total} repas ${shows}, dont ${upcoming} à venir : ${shopping}.`;
  }
  return [
    `${quoted(kept.name)} est gardé tel quel.`,
    parts === ""
      ? `${quoted(dish.name)} est supprimé.`
      : `${quoted(dish.name)} est supprimé avec ${parts}.`,
    moved,
  ];
}

/** « « Gratin dauphinois » fusionné dans « Gratin ». » */
export function mergedMessage(name: string, keptName: string): string {
  return `${quoted(name)} fusionné dans ${quoted(keptName)}.`;
}
