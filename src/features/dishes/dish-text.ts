/** Wording of the dishes screens, kept apart from the components. */
import type { DayMeals } from "@/lib/local-db/queries";
import type { CivilDate } from "@/lib/model/dates";
import type { ConflictKind } from "@/lib/model/schema";

export function ingredientCountLabel(count: number): string {
  if (count === 0) return "Aucun ingrédient";
  return count === 1 ? "1 ingrédient" : `${count} ingrédients`;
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
 * `author` is the first name of the other person. The local database only
 * knows their identifier for now: without a name, the date stands alone.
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

export interface UpcomingMeal {
  date: CivilDate;
  slot: "lunch" | "dinner";
}

/** The meals of `days` where the dish is planned, in order. */
export function mealsWithDish(
  days: DayMeals[],
  dishId: string,
): UpcomingMeal[] {
  return days.flatMap((day) =>
    (["lunch", "dinner"] as const)
      .filter((slot) => day[slot].some((entry) => entry.dish.id === dishId))
      .map((slot) => ({ date: day.date, slot })),
  );
}

/** "au déjeuner de dimanche 20" */
function mealPhrase({ date, slot }: UpcomingMeal): string {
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
