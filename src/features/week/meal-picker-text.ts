/**
 * Words of the panel that adds dishes to a meal, and the date each dish was
 * last planned. Pure functions.
 */
import type { DayMeals } from "@/lib/local-db/queries";
import type { CivilDate } from "@/lib/model/dates";
import type { MealSlot } from "@/lib/model/ids";

import { dayDate, dayName, dayNoun, SLOT_NOUN } from "./week-text";

/**
 * How far back « Dernière fois » looks. The local database has no read of
 * the last meal of a dish: the panel reads the meals of this many past days.
 */
export const LAST_TIME_LOOKBACK_DAYS = 366;

/**
 * The date of the last meal of each dish among `days`, before `today`.
 * Days are in order, as `useMeals` gives them.
 */
export function lastMealDates(
  days: DayMeals[],
  today: CivilDate,
): Map<string, CivilDate> {
  const last = new Map<string, CivilDate>();
  for (const day of days) {
    if (day.date >= today) continue;
    for (const entry of [...day.lunch, ...day.dinner]) {
      // Later days come later: the last write wins.
      last.set(entry.dish.id, day.date);
    }
  }
  return last;
}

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

/** The button of the foot: « Ajouter 2 plats », or what to do first. */
export function addButtonLabel(count: number): string {
  if (count === 0) return "Choisissez un plat";
  return count === 1 ? "Ajouter 1 plat" : `Ajouter ${count} plats`;
}

/** Under the title of the form that creates a dish from the panel. */
export const creationSubtitle = (date: CivilDate, slot: MealSlot) =>
  `Il sera ajouté au ${SLOT_NOUN[slot]} de ${dayNoun(date)} ${dayDate(date)}.`;

/**
 * Text of the empty state when no dish has the name searched, or when there
 * is no dish at all (`firstDish`).
 */
export const noResultText = (
  date: CivilDate,
  slot: MealSlot,
  firstDish = false,
) =>
  `${firstDish ? "Créez un premier plat" : "Créez-le maintenant"} : il rejoindra vos plats et le ${SLOT_NOUN[slot]} de ${dayNoun(date)}.`;

/** Shown instead of « Dernière fois » on a dish already in the meal. */
export const alreadyInMealLabel = (slot: MealSlot) =>
  `Déjà au ${SLOT_NOUN[slot]}`;
