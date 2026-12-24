/**
 * Words and dates of the week view. Pure functions: civil dates in, French
 * text out, whatever the time zone of the device.
 */
import type { DayMeals, MealRef } from "@/lib/local-db/hooks";
import { addDays, type CivilDate } from "@/lib/model/dates";
import type { MealSlot } from "@/lib/model/ids";
import { quoted } from "@/lib/quote";

/** The two meals of a day, always shown, always in this order. */
export const SLOTS: readonly MealSlot[] = ["lunch", "dinner"];

/** Title of a meal: « Déjeuner », « Dîner ». */
export const SLOT_TITLE: Record<MealSlot, string> = {
  lunch: "Déjeuner",
  dinner: "Dîner",
};

/** A meal inside a sentence: « déjeuner », « dîner ». */
export const SLOT_NOUN: Record<MealSlot, string> = {
  lunch: "déjeuner",
  dinner: "dîner",
};

/** Which meals a day has: the four cases of the design. */
export type DayCase = "both" | "lunch" | "dinner" | "none";

/** Free texts count: a meal with only « Restaurant » is planned. */
export function dayCase(day: Pick<DayMeals, "items">): DayCase {
  const lunch = day.items.lunch.length > 0;
  const dinner = day.items.dinner.length > 0;
  if (lunch && dinner) return "both";
  if (lunch) return "lunch";
  if (dinner) return "dinner";
  return "none";
}

/** Read with the two dots of a day in the week strip. */
export function dayPlanLabel(day: Pick<DayMeals, "items">): string {
  switch (dayCase(day)) {
    case "both":
      return "déjeuner et dîner prévus";
    case "lunch":
      return "déjeuner prévu";
    case "dinner":
      return "dîner prévu";
    case "none":
      return "aucun repas prévu";
  }
}

/** Noon UTC of a civil date: formatted in UTC, it never shifts by a day. */
const atNoon = (date: CivilDate) => new Date(`${date}T12:00:00Z`);

const format = (options: Intl.DateTimeFormatOptions) => {
  const formatter = new Intl.DateTimeFormat("fr-FR", {
    ...options,
    timeZone: "UTC",
  });
  return (date: CivilDate) => formatter.format(atNoon(date));
};

const weekday = format({ weekday: "long" });
const shortWeekday = format({ weekday: "short" });
const dayOfMonth = format({ day: "numeric" });
const dayAndMonth = format({ day: "numeric", month: "long" });
const monthOf = format({ month: "long" });

const capitalize = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);

/** « Samedi » */
export const dayName = (date: CivilDate) => capitalize(weekday(date));

/** « samedi » */
export const dayNoun = (date: CivilDate) => weekday(date);

/** « 19 décembre » */
export const dayDate = (date: CivilDate) => dayAndMonth(date);

/** « sam. » */
export const shortDayName = (date: CivilDate) => shortWeekday(date);

/** « 19 » */
export const dayNumber = (date: CivilDate) => dayOfMonth(date);

/**
 * The period of the window: « Du sam. 19 au ven. 25 décembre », or with both
 * months when it spans two: « Du lun. 28 décembre au dim. 3 janvier ».
 */
export function periodLabel(from: CivilDate, to: CivilDate): string {
  const start =
    monthOf(from) === monthOf(to)
      ? `${shortWeekday(from)} ${dayOfMonth(from)}`
      : `${shortWeekday(from)} ${dayAndMonth(from)}`;
  return `Du ${start} au ${shortWeekday(to)} ${dayAndMonth(to)}`;
}

/** « 9 repas prévus » */
export function plannedMealsLabel(count: number): string {
  if (count === 0) return "Aucun repas prévu";
  return count === 1 ? "1 repas prévu" : `${count} repas prévus`;
}

/** « Aujourd’hui », « Demain », or nothing for the other days. */
export function relativeDayLabel(
  date: CivilDate,
  today: CivilDate,
): string | null {
  if (date === today) return "Aujourd’hui";
  if (date === addDays(today, 1)) return "Demain";
  return null;
}

/** « Ajouter un plat au déjeuner de samedi » */
export const addDishLabel = (date: CivilDate, slot: MealSlot) =>
  `Ajouter un plat au ${SLOT_NOUN[slot]} de ${dayNoun(date)}`;

/** « Déjeuner de dimanche 20 décembre » */
export const mealTitle = (date: CivilDate, slot: MealSlot) =>
  `${SLOT_TITLE[slot]} de ${dayNoun(date)} ${dayDate(date)}`;

/** « Retirer du déjeuner » */
export const removeFromMealLabel = (slot: MealSlot) =>
  `Retirer du ${SLOT_NOUN[slot]}`;

/** « Gratin dauphinois retiré du déjeuner de dimanche. » */
export const removedMessage = (
  dishName: string,
  date: CivilDate,
  slot: MealSlot,
) => `${dishName} retiré du ${SLOT_NOUN[slot]} de ${dayNoun(date)}.`;

/** « « Restes du bourguignon » retiré du dîner de dimanche. » */
export const noteRemovedMessage = (
  label: string,
  date: CivilDate,
  slot: MealSlot,
) => `${quoted(label)} retiré du ${SLOT_NOUN[slot]} de ${dayNoun(date)}.`;

/**
 * Name of the « … » of a meal: « Dîner de jeudi : note, déplacer », or
 * « Dîner de jeudi : note » when there is nothing to move.
 */
export const mealMenuLabel = (
  date: CivilDate,
  slot: MealSlot,
  canMove: boolean,
) =>
  `${SLOT_TITLE[slot]} de ${dayNoun(date)} : note${canMove ? ", déplacer" : ""}`;

type MealContent = Pick<DayMeals, "items" | "remarks">;

/** What a slot holds: a meal, only its note, or nothing. */
export type Movable = "meal" | "note" | null;

export function movableOf(day: MealContent, slot: MealSlot): Movable {
  if (day.items[slot].length > 0) return "meal";
  return day.remarks[slot].length > 0 ? "note" : null;
}

/** « Déplacer le repas », in the menu of a meal. */
export const MOVE_ACTION: Record<NonNullable<Movable>, string> = {
  meal: "Déplacer le repas",
  note: "Déplacer la note",
};

export const movesOnlyANote = (day: MealContent, slot: MealSlot) =>
  movableOf(day, slot) === "note";

/**
 * What a slot holds, in a few words: « Quiche lorraine, Salade verte », or
 * « Note : 8 personnes » when it has nothing else. Null when it is free.
 */
export function mealContent(day: MealContent, slot: MealSlot): string | null {
  const names = day.items[slot].map((item) =>
    item.kind === "dish" ? item.dish.name : item.note.label,
  );
  if (names.length > 0) return names.join(", ");
  const notes = day.remarks[slot].map(({ remark }) => remark.label);
  return notes.length > 0 ? `Note : ${notes.join(", ")}` : null;
}

/** « Déplacer le dîner de jeudi » */
export const moveSheetTitle = (
  date: CivilDate,
  slot: MealSlot,
  noteOnly: boolean,
) =>
  `Déplacer ${noteOnly ? "la note du" : "le"} ${SLOT_NOUN[slot]} de ${dayNoun(date)}`;

/** Under the title: a press on a slot is enough. */
export function moveHint(noteOnly: boolean, hasNote: boolean): string {
  if (noteOnly) {
    return "Touchez un créneau, la note y va tout de suite. S’il est pris, les deux s’échangent.";
  }
  return `Touchez un créneau, le repas y va tout de suite${hasNote ? " avec sa note" : ""}. S’il est pris, les deux repas s’échangent.`;
}

/**
 * Name of a slot of the panel: « Dîner de mercredi 23 : échanger avec
 * Omelette aux champignons », « Dîner de vendredi 25, libre : déplacer ici ».
 */
export function moveCellLabel(
  day: MealContent & { date: CivilDate },
  slot: MealSlot,
  from: MealRef,
  noteOnly: boolean,
): string {
  const name = `${SLOT_TITLE[slot]} de ${dayNoun(day.date)} ${dayNumber(day.date)}`;
  if (day.date === from.date && slot === from.slot) {
    return `${name} : ${noteOnly ? "la note" : "le repas"} est ici`;
  }
  const content = mealContent(day, slot);
  return content === null
    ? `${name}, libre : déplacer ici`
    : `${name} : échanger avec ${content}`;
}

/**
 * What a move did: « Repas déplacé au dîner de vendredi. », « Dîner de jeudi
 * échangé avec le dîner de mercredi. ». `longPeriod`: more than seven days
 * are planned, and a day of the week alone may be two of them.
 */
export function movedMessage(
  move: { from: MealRef; to: MealRef; swapped: boolean },
  noteOnly: boolean,
  longPeriod: boolean,
): string {
  const nameOf = ({ date, slot }: MealRef) =>
    `${SLOT_NOUN[slot]} de ${dayNoun(date)}${longPeriod ? ` ${dayNumber(date)}` : ""}`;
  if (move.swapped) {
    return `${capitalize(nameOf(move.from))} échangé avec le ${nameOf(move.to)}.`;
  }
  return `${noteOnly ? "Note déplacée" : "Repas déplacé"} au ${nameOf(move.to)}.`;
}

/** Read before the text of a note: « Note du dîner de jeudi : ». */
export const remarkPrefix = (date: CivilDate, slot: MealSlot) =>
  `Note du ${SLOT_NOUN[slot]} de ${dayNoun(date)} :`;

/** Read after it: what a tap on the note does. */
export const REMARK_ACTION = "Modifier";

/** Title of the panel of a note: « Note du dîner ». */
export const remarkSheetTitle = (slot: MealSlot) =>
  `Note du ${SLOT_NOUN[slot]}`;

export const REMARK_HINT =
  "Visible dans Menus et dans l’historique, jamais dans la liste de courses.";

/** « Note retirée du dîner de jeudi. » */
export const remarkRemovedMessage = (date: CivilDate, slot: MealSlot) =>
  `Note retirée du ${SLOT_NOUN[slot]} de ${dayNoun(date)}.`;

/** From how many characters left the panel says so. */
const REMAINING_SHOWN_FROM = 20;

/** « 12 caractères restants », for the last ones only. */
export function remainingLabel(remaining: number): string | null {
  if (remaining > REMAINING_SHOWN_FROM) return null;
  return remaining > 1
    ? `${remaining} caractères restants`
    : `${remaining} caractère restant`;
}

/**
 * Said in the panel of a note when another device changed it since it was
 * opened: saving would write over a text nobody here has read.
 */
export function remarkChangedHint(
  opened: string | null,
  current: string | null,
): string | null {
  if (current === opened) return null;
  if (current === null) {
    return "Cette note vient d’être retirée. Enregistrer la remettra.";
  }
  return opened === null
    ? `Ce repas vient de recevoir une note : ${quoted(current)}. Enregistrer la remplacera.`
    : `Cette note vient de changer : ${quoted(current)}. Enregistrer la remplacera.`;
}

/** A pasted text on one line: a note has no line break. */
export const oneLine = (text: string) => text.replace(/\s*[\r\n]+\s*/g, " ");

/** The « … » of a meal, and its notes: what the focus goes back to. */
export const mealMenuId = (date: CivilDate, slot: MealSlot) =>
  `${dayAnchor(date)}-${slot}-menu`;
export const remarkElementId = (remarkId: string) => `note-${remarkId}`;

/** Read after the text of a free text entry, by screen readers only. */
export const FREE_TEXT_MENTION = "(texte libre, sans plat)";

/** Name of the field that changes a free text in place. */
export const editNoteLabel = (label: string) =>
  `Modifier le texte libre ${quoted(label)}`;

/** Anchor of a day, the target of its pill in the week strip. */
export const dayAnchor = (date: CivilDate) => `jour-${date}`;

/** A Monday: where a new week starts in a strip longer than seven days. */
export const isMonday = (date: CivilDate) => atNoon(date).getUTCDay() === 1;

/** « 14 jours » */
export const planLengthLabel = (length: number) => `${length} jours`;

/** Name of the button that opens the choice of the length of the period. */
export const planLengthButtonLabel = (length: number) =>
  `Durée de la période : ${planLengthLabel(length)}`;

/** The last day of a period of `length` days: « jusqu’au mar. 5 janvier ». */
export function planEndLabel(from: CivilDate, length: number): string {
  const end = addDays(from, length - 1);
  return `jusqu’au ${shortWeekday(end)} ${dayAndMonth(end)}`;
}

/**
 * The meals a shorter period leaves out of sight, kept all the same:
 * « 3 repas prévus après le jeu. 1 janvier restent enregistrés. »
 */
export function keptMealsLabel(
  count: number,
  from: CivilDate,
  length: number,
): string {
  const end = addDays(from, length - 1);
  const after = `après le ${shortWeekday(end)} ${dayAndMonth(end)}`;
  return count === 1
    ? `1 repas prévu ${after} reste enregistré.`
    : `${count} repas prévus ${after} restent enregistrés.`;
}
