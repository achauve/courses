/**
 * Words and dates of the history. Pure functions: civil dates in, French
 * text out, whatever the time zone of the device.
 */
import type { DayMeals, HistoryWeek } from "@/lib/local-db/hooks";
import type { CivilDate } from "@/lib/model/dates";
import type { MealSlot } from "@/lib/model/ids";

import {
  dayName,
  dayNoun,
  dayNumber,
  relativeDayLabel,
  shortDayName,
  SLOT_NOUN,
} from "@/features/week/week-text";

/** Noon UTC of a civil date: formatted in UTC, it never shifts by a day. */
const atNoon = (date: CivilDate) => new Date(`${date}T12:00:00Z`);
const format = (options: Intl.DateTimeFormatOptions) => {
  const formatter = new Intl.DateTimeFormat("fr-FR", {
    ...options,
    timeZone: "UTC",
  });
  return (date: CivilDate) => formatter.format(atNoon(date));
};
const dayOfMonth = format({ day: "numeric" });
const dayAndMonth = format({ day: "numeric", month: "long" });
const dayMonthYear = format({ day: "numeric", month: "long", year: "numeric" });
const monthOf = format({ month: "long" });
const yearOf = (date: CivilDate) => date.slice(0, 4);

/** How many weeks are shown at first, and added by « Afficher les semaines précédentes ». */
export const WEEKS_PER_PAGE = 4;

/** Follows the name of a dish deleted since. */
export const DELETED_DISH_MENTION = "(plat supprimé)";

/**
 * Title of a week: « Du 14 au 18 décembre », « Du 30 novembre au 6 décembre »,
 * with the years when the week is not of this year or spans two:
 * « Du 28 décembre 2026 au 3 janvier 2027 ». One day: « Lundi 21 décembre ».
 */
export function weekTitle(
  week: Pick<HistoryWeek, "monday" | "until">,
  today: CivilDate,
): string {
  const { monday: from, until: to } = week;
  const withYears = yearOf(from) !== yearOf(to) || yearOf(to) !== yearOf(today);
  if (from === to) {
    return `${dayName(from)} ${withYears ? dayMonthYear(from) : dayAndMonth(from)}`;
  }
  if (yearOf(from) !== yearOf(to)) {
    return `Du ${dayMonthYear(from)} au ${dayMonthYear(to)}`;
  }
  const end = withYears ? dayMonthYear(to) : dayAndMonth(to);
  const start =
    monthOf(from) === monthOf(to) ? dayOfMonth(from) : dayAndMonth(from);
  return `Du ${start} au ${end}`;
}

/**
 * « 9 repas », « Aucun repas » for a week of notes alone, and for this week
 * « Semaine en cours, jusqu’à hier · 8 repas ».
 */
export function weekSubtitle(
  week: Pick<HistoryWeek, "current" | "mealCount">,
): string {
  const none = week.mealCount === 0;
  if (week.current) {
    return `Semaine en cours, jusqu’à hier · ${none ? "aucun" : week.mealCount} repas`;
  }
  return `${none ? "Aucun" : week.mealCount} repas`;
}

/** The day in front of its meals: « lun. 14 ». */
export const historyDayLabel = (date: CivilDate) =>
  `${shortDayName(date)} ${dayOfMonth(date)}`;

/** Completes the day for screen readers: « décembre », « décembre 2025 ». */
export function historyDayRest(date: CivilDate, today: CivilDate): string {
  const month = monthOf(date);
  return yearOf(date) === yearOf(today) ? month : `${month} ${yearOf(date)}`;
}

/** A meal of the planned period in a sentence: « dîner de lundi 21 ». */
export const targetMealName = (date: CivilDate, slot: MealSlot) =>
  `${SLOT_NOUN[slot]} de ${dayNoun(date)} ${dayNumber(date)}`;

/** A day of the planned period: « Aujourd’hui », « Demain », « Lundi 21 ». */
export const targetDayName = (date: CivilDate, today: CivilDate) =>
  relativeDayLabel(date, today) ?? `${dayName(date)} ${dayNumber(date)}`;

/** What a day of the planned period already holds: « Déjeuner prévu ». */
export function targetDayPlan(day: Pick<DayMeals, "items">): string {
  const lunch = day.items.lunch.length > 0;
  const dinner = day.items.dinner.length > 0;
  if (lunch && dinner) return "Déjeuner et dîner prévus";
  if (lunch) return "Déjeuner prévu";
  if (dinner) return "Dîner prévu";
  return "Aucun repas prévu";
}

/** « Reprendre au déjeuner de samedi 19 » */
export const reuseSlotLabel = (date: CivilDate, slot: MealSlot) =>
  `Reprendre au ${targetMealName(date, slot)}`;

/** The main button of the panel: « Ajouter au dîner de lundi 21 ». */
export const reuseButtonLabel = (date: CivilDate, slot: MealSlot) =>
  `Ajouter au ${targetMealName(date, slot)}`;

const plural = (count: number, one: string, many: string) =>
  count === 1 ? `1 ${one}` : `${count} ${many}`;

/**
 * Said once a meal is taken up again, with what was really added:
 * « 2 plats ajoutés au dîner de lundi 21. », « 1 plat et 1 texte libre
 * ajoutés au … », or that the meal held everything already.
 */
export function reusedMessage(
  added: { dishes: number; notes: number },
  date: CivilDate,
  slot: MealSlot,
): string {
  const target = targetMealName(date, slot);
  const parts = [
    added.dishes > 0 ? plural(added.dishes, "plat", "plats") : null,
    added.notes > 0
      ? plural(added.notes, "texte libre", "textes libres")
      : null,
  ].filter((part) => part !== null);
  if (parts.length === 0) return `Tout est déjà prévu au ${target}.`;
  const many = added.dishes + added.notes > 1;
  return `${parts.join(" et ")} ${many ? "ajoutés" : "ajouté"} au ${target}.`;
}

/** Why a deleted dish stays behind: « Tajine d’agneau n’est plus dans vos plats : il ne sera pas repris. » */
export function notReusedMessage(names: string[]): string {
  if (names.length === 1) {
    return `${names[0]} n’est plus dans vos plats : il ne sera pas repris.`;
  }
  const list = `${names.slice(0, -1).join(", ")} et ${names[names.length - 1]}`;
  return `${list} ne sont plus dans vos plats : ils ne seront pas repris.`;
}
