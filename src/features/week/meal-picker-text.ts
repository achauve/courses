/**
 * Words of the panel that adds dishes and free texts to a meal. Pure
 * functions.
 */
import type { NoteUse } from "@/lib/local-db/hooks";
import type { CivilDate } from "@/lib/model/dates";
import type { MealSlot } from "@/lib/model/ids";
import { searchKey } from "@/lib/model/labels";
import { quoted } from "@/lib/quote";

import { dayDate, dayName, dayNoun, SLOT_NOUN } from "./week-text";

const atNoon = (date: CivilDate) => new Date(`${date}T12:00:00Z`);
const shortDate = new Intl.DateTimeFormat("fr-FR", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

/** « Dernière fois : jeu. 17 déc. » */
export const lastTimeLabel = (date: CivilDate) =>
  `Dernière fois : ${shortDate.format(atNoon(date))}`;

/** « Ajouter au dîner » */
export const pickerTitle = (slot: MealSlot) => `Ajouter au ${SLOT_NOUN[slot]}`;

/** « Lundi 21 décembre » */
export const pickerSubtitle = (date: CivilDate) =>
  `${dayName(date)} ${dayDate(date)}`;

const countOf = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/**
 * The button of the foot: « Ajouter 2 plats », « Ajouter 1 plat et 1 texte
 * libre », or what to do first.
 */
export function addButtonLabel(dishes: number, notes = 0): string {
  if (dishes === 0 && notes === 0) return "Choisissez un plat";
  const parts = [
    dishes > 0 ? countOf(dishes, "plat", "plats") : null,
    notes > 0 ? countOf(notes, "texte libre", "textes libres") : null,
  ].filter((part) => part !== null);
  return `Ajouter ${parts.join(" et ")}`;
}

/** Title of the gestures offered for what was typed: « Avec « restau » ». */
export const withQueryTitle = (query: string) => `Avec ${quoted(query)}`;

/** « Créer le plat « Restau » » */
export const createDishLabel = (name: string) =>
  `Créer le plat ${quoted(name)}`;
export const CREATE_DISH_HINT =
  "Avec ses ingrédients, pour la liste de courses";

/** « Noter « restau » tel quel »: the text is kept as typed. */
export const noteAsIsLabel = (text: string) => `Noter ${quoted(text)} tel quel`;
export const NOTE_HINT = "Sans plat : rien n’est ajouté à la liste de courses";

/** No dish matches, but free texts already written do. */
export const noDishContains = (query: string) =>
  `Aucun plat ne contient ${quoted(query)}.`;

/** The empty state when no dish has the name searched. */
export const NO_DISH_TEXT =
  "Créez-le pour l’ajouter à vos plats, ou notez-le tel quel pour ce seul repas.";

/** The free texts already written that contain what was typed. */
export function matchingNotes(uses: NoteUse[], query: string): NoteUse[] {
  const key = searchKey(query);
  if (key === "") return [];
  return uses.filter((use) => searchKey(use.label).includes(key));
}

/**
 * Under a free text already written: « Déjà noté, sans plat · dernière fois
 * mer. 16 déc. », or the day it is planned when it never was in a past meal.
 */
export function noteUseLabel(use: NoteUse): string {
  const when =
    use.lastDate !== null
      ? `dernière fois ${shortDate.format(atNoon(use.lastDate))}`
      : `prévu ${shortDate.format(atNoon(use.nextDate!))}`;
  return `Déjà noté, sans plat · ${when}`;
}

/** Under the title of the form that creates a dish from the panel. */
export const creationSubtitle = (date: CivilDate, slot: MealSlot) =>
  `Il sera ajouté au ${SLOT_NOUN[slot]} de ${dayNoun(date)} ${dayDate(date)}.`;

/** Text of the empty state when there is no dish at all. */
export const firstDishText = (date: CivilDate, slot: MealSlot) =>
  `Créez un premier plat : il rejoindra vos plats et le ${SLOT_NOUN[slot]} de ${dayNoun(date)}.`;

/** Shown instead of « Dernière fois » on a dish or a text already in the meal. */
export const alreadyInMealLabel = (slot: MealSlot) =>
  `Déjà au ${SLOT_NOUN[slot]}`;
