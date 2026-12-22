/** Wording of the bulk actions of the table (ticket #107). */
import type { UpcomingMeal } from "@/lib/local-db/hooks";
import { COURSE_LABELS, type Course } from "@/lib/model/courses";
import { quoted } from "@/lib/quote";

import { dishCountLabel, mealPhrase } from "./dish-text";

/** At most this many dishes are named in a confirmation. */
const NAMED_DISHES = 3;
/** At most this many meals are named in a confirmation. */
const NAMED_MEALS = 4;

const and = (items: string[]) =>
  new Intl.ListFormat("fr-FR", { type: "conjunction" }).format(items);

/** « 3 plats sélectionnés » */
export function selectedCountLabel(count: number): string {
  return count === 1 ? "1 plat sélectionné" : `${count} plats sélectionnés`;
}

/** « « Rapide » ajoutée à 3 plats. » */
export function categoryAddedMessage(label: string, count: number): string {
  return `${quoted(label)} ajoutée à ${dishCountLabel(count)}.`;
}

/** « « Rapide » retirée de 3 plats. » */
export function categoryRemovedMessage(label: string, count: number): string {
  return `${quoted(label)} retirée de ${dishCountLabel(count)}.`;
}

/** « 3 plats passés en « Dessert ». » */
export function courseSetMessage(course: Course, count: number): string {
  const verb = count === 1 ? "passé" : "passés";
  return `${dishCountLabel(count)} ${verb} en ${quoted(COURSE_LABELS[course])}.`;
}

/** « 3 plats supprimés. » */
export function dishesRemovedMessage(count: number): string {
  return count === 1 ? "1 plat supprimé." : `${count} plats supprimés.`;
}

export const NOTHING_CHANGED =
  "Rien n’a changé : ces plats étaient déjà ainsi.";
export const BULK_FAILED = "L’action n’a pas pu être enregistrée. Réessayez.";

/**
 * Where a category already is, in a menu: « Déjà sur les 3 », « Déjà sur
 * 1 » for an addition; « Sur les 3 », « Sur 2 » for a removal.
 */
export function categoryUseNote(
  count: number,
  selected: number,
  verb: "add" | "remove",
): string {
  const all = count === selected;
  const where = all ? (selected === 1 ? "le plat" : `les ${selected}`) : count;
  return verb === "add" ? `Déjà sur ${where}` : `Sur ${where}`;
}

/** « Supprimer 3 plats ? », or the name of the only one. */
export function deletionTitle(names: string[]): string {
  return names.length === 1
    ? `Supprimer ${quoted(names[0])} ?`
    : `Supprimer ${names.length} plats ?`;
}

export function deletionConfirmLabel(count: number): string {
  return count === 1 ? "Supprimer le plat" : `Supprimer les ${count} plats`;
}

/**
 * What deleting the dishes entails: up to three names (« et 9 autres »),
 * the upcoming meals they leave (up to four, « et 2 autres repas »), and the
 * past meals that keep them.
 */
export function bulkDeletionText(
  names: string[],
  meals: UpcomingMeal[],
): string {
  const named = names.map(quoted);
  const rest = named.length - NAMED_DISHES;
  const dishes =
    rest > 0
      ? `${named.slice(0, NAMED_DISHES).join(", ")} et ${rest} ${rest === 1 ? "autre" : "autres"}`
      : and(named);
  const one = names.length === 1;
  const history = "Les repas déjà passés gardent leur nom dans l’historique.";
  if (meals.length === 0) {
    const planned = one ? "n’est prévu" : "ne sont prévus";
    return `${dishes} ${planned} dans aucun repas à venir. ${history}`;
  }
  const phrases = meals.slice(0, NAMED_MEALS).map(mealPhrase);
  const more = meals.length - NAMED_MEALS;
  const list =
    more > 0
      ? `${phrases.join(", ")} et ${more} ${more === 1 ? "autre repas" : "autres repas"}`
      : and(phrases);
  const removal = one
    ? "sera retiré des repas à venir où il est prévu"
    : "seront retirés des repas à venir où ils sont prévus";
  return `${dishes} ${removal} : ${list}. ${history}`;
}
