/** Wording of the dishes screens, kept apart from the components. */
import type { ConflictKind, UpcomingMeal } from "@/lib/local-db/hooks";
import { COURSE_FILTER_LABELS, type Course } from "@/lib/model/courses";
import type { CivilDate } from "@/lib/model/dates";
import { quoted } from "@/lib/quote";

export function ingredientCountLabel(count: number): string {
  if (count === 0) return "Aucun ingrédient";
  return count === 1 ? "1 ingrédient" : `${count} ingrédients`;
}

/**
 * The ingredients of a dish, in a line: « 3 ingrédients »; for a dish
 * without any, with its store when it has one (ticket #124): « Aucun
 * ingrédient · Marché ».
 */
export function dishIngredientsLabel(dish: {
  ingredients: readonly unknown[];
  defaultStore: { label: string } | null;
}): string {
  const count = ingredientCountLabel(dish.ingredients.length);
  return dish.ingredients.length === 0 && dish.defaultStore !== null
    ? `${count} · ${dish.defaultStore.label}`
    : count;
}

export function dishCountLabel(count: number): string {
  return count === 1 ? "1 plat" : `${count} plats`;
}

export function categoryCountLabel(count: number): string {
  return count === 1 ? "1 catégorie" : `${count} catégories`;
}

/** "3 plats sur 15": what a search or a filter leaves of the list. */
export function resultCountLabel(shown: number, total: number): string {
  return `${dishCountLabel(shown)} sur ${total}`;
}

/** "tajine" → "Tajine", to offer the creation of the dish searched for. */
export function capitalize(text: string): string {
  const trimmed = text.trim();
  return trimmed.charAt(0).toLocaleUpperCase("fr") + trimmed.slice(1);
}

interface ConflictInfo {
  conflictKind: ConflictKind | null;
  conflictAt: string | null;
}

/** "18/12 à 19:42", in the time zone of the device. */
export function formatConflictDate(at: string, timeZone?: string): string {
  const date = new Date(at);
  const day = new Intl.DateTimeFormat("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    timeZone,
  }).format(date);
  const time = new Intl.DateTimeFormat("fr-FR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  }).format(date);
  return `${day} à ${time}`;
}

/**
 * Mention of a row in conflict: "Conflit · Alex, 18/12 à 19:42" for a copy
 * that keeps a set-aside version, "Conflit · suppression par Alex, …" for a
 * row whose deletion was refused. `null` for a row without conflict.
 *
 * `author` is the first name of the member who made the other version (or
 * the deletion), whoever it is: unknown before the first
 * synchronisation, the date then stands alone.
 */
export function conflictLabel(
  row: ConflictInfo,
  options: { author?: string; timeZone?: string } = {},
): string | null {
  if (row.conflictKind === null || row.conflictAt === null) return null;
  const date = formatConflictDate(row.conflictAt, options.timeZone);
  const { author } = options;
  if (row.conflictKind === "delete") {
    return author
      ? `Conflit · suppression par ${author}, ${date}`
      : `Conflit · suppression, ${date}`;
  }
  return author ? `Conflit · ${author}, ${date}` : `Conflit · ${date}`;
}

/** "au déjeuner de dimanche 20" */
export function mealPhrase({ date, slot }: UpcomingMeal): string {
  const [year, month, day] = date.split("-").map(Number);
  const weekday = new Intl.DateTimeFormat("fr-FR", { weekday: "long" }).format(
    new Date(year, month - 1, day),
  );
  return `${slot === "lunch" ? "au déjeuner" : "au dîner"} de ${weekday} ${day}`;
}

const HISTORY_SENTENCE =
  "Les repas déjà passés gardent sa trace dans l’historique.";

/** What deleting a dish entails, for the confirmation. */
export function deletionConsequence(meals: UpcomingMeal[]): string {
  if (meals.length === 0) {
    return `Ce plat n’est prévu dans aucun repas à venir. ${HISTORY_SENTENCE}`;
  }
  const list = new Intl.ListFormat("fr-FR", { type: "conjunction" }).format(
    meals.map(mealPhrase),
  );
  const removal =
    meals.length === 1
      ? "il sera retiré de ce repas"
      : "il sera retiré de ces repas";
  return `Ce plat est prévu ${list} : ${removal}. ${HISTORY_SENTENCE}`;
}

/**
 * Where a filtered list of dishes looked, after « Aucun plat… »: « dans
 * « Froid » », « parmi les desserts », « parmi les desserts de « Froid » et
 * « Rapide » »; empty without filter. Several categories are all required
 * (ticket #154): « A », « B » et « C ».
 */
export function filterScope(
  categories: readonly { label: string }[],
  course: Course | null,
): string {
  const among =
    course === null
      ? null
      : `parmi les ${COURSE_FILTER_LABELS[course].toLowerCase()}`;
  if (categories.length === 0) return among ?? "";
  const named = new Intl.ListFormat("fr-FR", { type: "conjunction" }).format(
    categories.map((category) => quoted(category.label)),
  );
  return among === null ? `dans ${named}` : `${among} de ${named}`;
}

/**
 * Under « Aucun plat… » when filters, not a search, leave nothing: where
 * such dishes will show.
 */
export function noFilteredDishText(
  categoryCount: number,
  withCourse: boolean,
): string {
  const kind = withCourse ? "Les plats de ce type" : "Les plats";
  if (categoryCount === 0) return "Les plats de ce type s’afficheront ici.";
  const place =
    categoryCount === 1 ? "dans cette catégorie" : "dans toutes ces catégories";
  return `${kind} rangés ${place} s’afficheront ici.`;
}

/** « Aucun plat » with what was searched and filtered, as a title. */
export function noDishTitle(
  query: string,
  categories: readonly { label: string }[],
  course: Course | null,
): string {
  return [
    "Aucun plat",
    query === "" ? null : `nommé ${quoted(query)}`,
    filterScope(categories, course) || null,
  ]
    .filter((part) => part !== null)
    .join(" ");
}

const dayMonth = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const dayMonthYear = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const DAY_MS = 24 * 60 * 60 * 1000;
/** Beyond about six months from today, a day and a month are ambiguous. */
const YEAR_SHOWN_AFTER_DAYS = 182;

/**
 * « 12 déc. », a day of a meal in the table; « 12 déc. 2024 » when it is
 * more than six months away from `today`.
 */
export function mealDayLabel(date: CivilDate, today: CivilDate): string {
  const day = new Date(`${date}T12:00:00Z`);
  const distance = Math.abs(day.getTime() - Date.parse(`${today}T12:00:00Z`));
  return (
    distance > YEAR_SHOWN_AFTER_DAYS * DAY_MS ? dayMonthYear : dayMonth
  ).format(day);
}
