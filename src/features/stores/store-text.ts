/** Wording of the stores screen, kept apart from the components. */
import { normalizeLabel } from "@/lib/model/labels";
import type { Store } from "@/lib/model/schema";
import { quoted } from "@/lib/quote";

/** "Aucun ingrédient", "1 ingrédient", "20 ingrédients": what carries a store. */
export function ingredientCountLabel(count: number): string {
  if (count === 0) return "Aucun ingrédient";
  return count === 1 ? "1 ingrédient" : `${count} ingrédients`;
}

export function deletionTitle(label: string): string {
  return `Supprimer le magasin ${quoted(label)} ?`;
}

const NOTHING_DELETED = "Aucun plat ni ingrédient n’est supprimé.";
const NOTHING_DELETED_REGULAR =
  "Aucun plat, ingrédient ni article régulier n’est supprimé.";

/** « son article régulier », « ses 3 articles réguliers » */
function regularItems(count: number): string {
  return count === 1
    ? "son article régulier"
    : `ses ${count} articles réguliers`;
}

/**
 * What goes « Sans magasin » with a store: its ingredients, its regular
 * items (ticket #164) and its articles of the shopping list.
 */
function withoutStoreText(ingredients: number, regulars: number): string {
  const none = quoted("Sans magasin");
  if (ingredients === 0) {
    return `Aucun ingrédient ne le porte. Les articles de la liste de courses rangés dans ce magasin${
      regulars === 0 ? "" : ` et ${regularItems(regulars)}`
    } passeront ${none}.`;
  }
  const subject =
    ingredients === 1 ? "Son ingrédient" : `Ses ${ingredients} ingrédients`;
  const verb = ingredients + regulars === 1 ? "passera" : "passeront";
  return `${subject}${
    regulars === 0 ? "" : ` et ${regularItems(regulars)}`
  } ${verb} ${none}, dans vos plats comme dans la liste de courses.`;
}

/**
 * What deleting a store entails: its ingredients and its regular items go
 * « Sans magasin », and its dishes without ingredient go to the default
 * store of the household if there is still one (`fallbackStore`), else
 * « Sans magasin » too.
 */
export function deletionText(
  ingredientCount: number,
  dishCount = 0,
  fallbackStore: string | null = null,
  regularItemCount = 0,
): string {
  const ingredients = withoutStoreText(ingredientCount, regularItemCount);
  const where =
    fallbackStore === null
      ? quoted("Sans magasin")
      : `dans le magasin par défaut, ${quoted(fallbackStore)}`;
  const dishes =
    dishCount === 0
      ? ""
      : dishCount === 1
        ? ` Son plat sans ingrédient ira ${where}.`
        : ` Ses ${dishCount} plats sans ingrédient iront ${where}.`;
  return `${ingredients}${dishes} ${
    regularItemCount === 0 ? NOTHING_DELETED : NOTHING_DELETED_REGULAR
  }`;
}

export const NAME_MISSING = "Donnez un nom au magasin.";
export const NAME_TAKEN = "Ce magasin existe déjà.";

/**
 * What prevents `label` from naming a store: empty, or the name of another
 * one (case and spaces aside). `null` when it is fine.
 */
export function storeLabelError(
  label: string,
  stores: readonly Store[],
  /** The store being renamed, which may keep its name. */
  ownId?: string,
): string | null {
  const key = normalizeLabel(label);
  if (key === "") return NAME_MISSING;
  const taken = stores.some(
    (store) => store.id !== ownId && normalizeLabel(store.label) === key,
  );
  return taken ? NAME_TAKEN : null;
}

/** Read after a move: « Boucherie, position 2 sur 4 ». */
export function positionLabel(
  label: string,
  index: number,
  count: number,
): string {
  return `${label}, position ${index + 1} sur ${count}`;
}
