/**
 * Words of the shopping list. Pure functions: lines of the list in, French
 * text out.
 */
import type { ShoppingLine, ShoppingLineView } from "@/lib/local-db/hooks";
import type { CivilDate } from "@/lib/model/dates";
import type { MealSlot } from "@/lib/model/ids";
import { LABEL_MAX_LENGTH } from "@/lib/model/schema";
import { quoted } from "@/lib/quote";

import { dayNoun, dayNumber, SLOT_NOUN, SLOT_TITLE } from "../week/week-text";

import { MAX_IMPORT_ITEMS, type PastedList } from "./pasted-list";

type Source = ShoppingLine["sources"][number];
type PlannedSource = Extract<Source, { kind: "planned" }>;
/** A planned dish without ingredient: the line is the dish itself. */
type DishSource = Extract<Source, { kind: "dish" }>;

const planned = (line: Pick<ShoppingLine, "sources">) =>
  line.sources.filter(
    (source): source is PlannedSource => source.kind === "planned",
  );

const dishes = (line: Pick<ShoppingLine, "sources">) =>
  line.sources.filter((source): source is DishSource => source.kind === "dish");

/** Each dish once, in the order of the meals. */
const dishNames = (sources: (PlannedSource | DishSource)[]) => [
  ...new Set(sources.map((source) => source.dishName)),
];

/** « le dîner de mardi » */
const mealPhrase = ({ date, slot }: { date: CivilDate; slot: MealSlot }) =>
  `le ${SLOT_NOUN[slot]} de ${dayNoun(date)}`;

/**
 * What a line of a dish without ingredient says, never the dish's name again:
 * « Plat à prévoir · Dîner de mardi 22 », « Plat à prévoir · 2 repas ».
 */
export function dishLineLabel(line: Pick<ShoppingLine, "sources">): string {
  const sources = dishes(line);
  if (sources.length === 0) return "";
  if (sources.length > 1) return `Plat à prévoir · ${sources.length} repas`;
  return `Plat à prévoir · ${mealLabel(sources[0]!.date, sources[0]!.slot)}`;
}

/**
 * Who the sources are for, in « Reste pour … »: the dish of an ingredient,
 * the meal of a dish to plan (its name is already the label of the line).
 */
const forWhom = (sources: Source[]) => [
  ...new Set(
    sources.flatMap((source) =>
      source.kind === "planned"
        ? [source.dishName]
        : source.kind === "dish"
          ? [mealPhrase(source)]
          : [],
    ),
  ),
];

/** A line checked for some of its dishes only: « Ligne cochée en partie ». */
export function isPartlyChecked(
  line: Pick<ShoppingLine, "checked" | "sources">,
) {
  return !line.checked && line.sources.some((source) => source.checked);
}

/** `aria-checked` of a line: true, false or "mixed". */
export const checkState = (line: Pick<ShoppingLine, "checked" | "sources">) =>
  line.checked ? true : isPartlyChecked(line) ? ("mixed" as const) : false;

/**
 * The dishes of a line: « Quiche lorraine », « Salade verte · 2 repas » when
 * the same dish comes back, « 3 plats · Gratin dauphinois, Soupe… ».
 */
export function dishesLabel(line: Pick<ShoppingLine, "sources">): string {
  const sources = planned(line);
  const names = dishNames(sources);
  if (names.length === 0) return "";
  if (names.length > 1) return `${names.length} plats · ${names.join(", ")}`;
  const meals = new Set(sources.map((source) => source.mealDishId)).size;
  return meals > 1 ? `${names[0]} · ${meals} repas` : names[0];
}

/**
 * Under the label of a line, one text per line: what is left to buy when it
 * is checked in part, where it was moved from, or else where it comes from.
 */
export function lineMeta(line: ShoppingLineView): string[] {
  const sources = line.sources.filter((source) => source.kind !== "manual");
  const meta: string[] = [];
  if (isPartlyChecked(line) && sources.length > 0) {
    const left = forWhom(sources.filter((source) => !source.checked));
    const taken = forWhom(sources.filter((source) => source.checked));
    const parts = [`Reste pour ${left.join(", ")}`];
    if (taken.length > 0) parts.push(`déjà pris pour ${taken.join(", ")}`);
    meta.push(parts.join(" · "));
  }
  if (line.movedFrom) {
    meta.push(
      line.movedFrom.store
        ? `Déplacé depuis ${line.movedFrom.store.label}`
        : "Déplacé, d’habitude sans magasin",
    );
  }
  if (meta.length === 0) {
    if (sources.length === 0) meta.push("Ajouté à la main");
    if (planned(line).length > 0) meta.push(dishesLabel(line));
  }
  // A dish to plan always says so, moved or not: its label is the dish's
  // name, and nothing else would tell it from an article.
  if (dishes(line).length > 0 && !isPartlyChecked(line)) {
    meta.push(dishLineLabel(line));
  }
  return meta;
}

/**
 * Under « Supprimer l'article », for an article of the menu (ticket #159):
 * it leaves the list only.
 */
export const MENU_KEPT_NOTE = "Le plat reste prévu dans le menu.";

/** After deleting an article: « « Piles » supprimé de la liste. » */
export const removedMessage = (label: string) =>
  `${quoted(label)} supprimé de la liste.`;

/** Fold every store with something to buy, or unfold them (ticket #276). */
export const FOLD_ALL_ACTION = "Tout replier";
export const UNFOLD_ALL_ACTION = "Tout déplier";

/**
 * Under the list, the stores without any article in it: « Aucun article pour
 * Boulangerie. », « … pour Boulangerie, Caviste et Primeur. »
 */
export const emptyStoresLabel = (names: readonly string[]) =>
  `Aucun article pour ${new Intl.ListFormat("fr", { type: "conjunction" }).format(names)}.`;

/** Empties the « Pris » of a store (ticket #162). */
export const CLEAR_ACTION = "Vider";

/** Name of that button: « Vider les articles pris de Marché ». */
export const clearTakenLabel = (store: { label: string } | null) =>
  `${CLEAR_ACTION} les articles pris ${store ? `de ${store.label}` : "sans magasin"}`;

/** After it: « 3 articles pris retirés de Marché. » */
export const clearedMessage = (
  count: number,
  store: { label: string } | null,
) =>
  `${plural(count, "article pris", "articles pris")} ${
    store ? "" : "sans magasin "
  }${count === 1 ? "retiré" : "retirés"}${store ? ` de ${store.label}` : ""}.`;

/** Under the title: « 23 à acheter · 22 pris ». */
export function listCountLabel(remaining: number, total: number): string {
  if (total === 0) return "Rien à acheter";
  if (remaining === 0) {
    return total === 1 ? "1 article, pris" : `${total} articles, tous pris`;
  }
  return `${remaining} à acheter · ${total - remaining} pris`;
}

/** Beside the name of a store: « 12 à acheter ». */
export const toBuyLabel = (count: number) => `${count} à acheter`;

/** A store where everything is taken: « Tout est pris · 13 ». */
export const allTakenLabel = (count: number) => `Tout est pris · ${count}`;

/** Above the taken articles of a store: « Pris · 8 ». */
export const takenLabel = (count: number) => `Pris · ${count}`;

/** The badge of the Courses tab, read by screen readers. */
export const toBuyBadgeLabel = (count: number) =>
  count === 1 ? "1 article à acheter" : `${count} articles à acheter`;

/** Name of the store of a line, or « Sans magasin ». */
export const storeName = (store: { label: string } | null) =>
  store?.label ?? "Sans magasin";

/** Under the title of the sheet of an article: « Magasin bio · 2 plats ». */
export function sheetSubtitle(
  line: Pick<ShoppingLine, "sources">,
  store: { label: string } | null,
): string {
  const names = dishNames([...planned(line), ...dishes(line)]);
  const from =
    names.length === 0
      ? "Ajouté à la main"
      : names.length === 1
        ? "1 plat"
        : `${names.length} plats`;
  return `${storeName(store)} · ${from}`;
}

/** The meal of a dish in the sheet: « Déjeuner de mercredi 23 ». */
export const mealLabel = (date: CivilDate, slot: MealSlot) =>
  `${SLOT_TITLE[slot]} de ${dayNoun(date)} ${dayNumber(date)}`;

/** The toast after a move: « « Œufs » déplacé vers Marché, pour cette fois. » */
export const movedMessage = (label: string, store: { label: string } | null) =>
  `${quoted(label)} déplacé ${store ? `vers ${store.label}` : "hors magasin"}, pour cette fois.`;

const plural = (count: number, one: string, many: string) =>
  count === 1 ? `1 ${one}` : `${count} ${many}`;

/** The preview of an import: « 12 articles à importer ». */
export const importCountLabel = (count: number) =>
  count === 0
    ? "Aucun article à importer"
    : plural(count, "article à importer", "articles à importer");

/** The button of an import: « Importer 12 articles ». */
export const importButtonLabel = (count: number) =>
  count === 0 ? "Importer" : `Importer ${plural(count, "article", "articles")}`;

/** What else the preview of an import says, one sentence per kind of line. */
export function importNotes(
  list: Pick<PastedList, "checked" | "tooLong" | "duplicates" | "overLimit">,
): string[] {
  const notes: string[] = [];
  if (list.checked > 0) {
    notes.push(
      plural(list.checked, "ligne cochée ignorée", "lignes cochées ignorées"),
    );
  }
  if (list.tooLong > 0) {
    notes.push(
      `${plural(list.tooLong, "ligne trop longue", "lignes trop longues")} (plus de ${LABEL_MAX_LENGTH} caractères), non ${list.tooLong === 1 ? "importée" : "importées"}`,
    );
  }
  if (list.duplicates > 0) {
    notes.push(plural(list.duplicates, "doublon réuni", "doublons réunis"));
  }
  if (list.overLimit > 0) {
    notes.push(
      `${MAX_IMPORT_ITEMS} articles au plus par import : ${plural(list.overLimit, "ligne de plus non importée", "lignes de plus non importées")}`,
    );
  }
  return notes;
}

/** After an import: « 12 articles ajoutés à Boulangerie. » */
export const importedMessage = (
  count: number,
  store: { label: string } | null,
) =>
  `${plural(count, "article ajouté", "articles ajoutés")}${store ? ` à ${store.label}` : ", sans magasin"}.`;

// --- Articles réguliers (ticket #164) ----------------------------------------

export const REGULAR_TITLE = "Articles réguliers";

/** Of the links to the screen where they are managed. */
export const MANAGE_REGULAR = "Gérer";
export const manageRegularLabel = `${MANAGE_REGULAR} les articles réguliers`;

/** The button of the panel: « Ajouter 4 articles ». */
export const addRegularLabel = (count: number) =>
  count === 0 ? "Ajouter" : `Ajouter ${plural(count, "article", "articles")}`;

/** For screen readers: « 4 articles cochés ». */
export const regularCountLabel = (count: number) =>
  count === 0
    ? "Aucun article coché"
    : plural(count, "article coché", "articles cochés");

/** After it: « 4 articles ajoutés à la liste. » */
export const regularAddedMessage = (count: number) =>
  `${plural(count, "article ajouté", "articles ajoutés")} à la liste.`;

/** « « Sacs poubelle » ajouté aux articles réguliers. » */
export const madeRegularMessage = (label: string) =>
  `${quoted(label)} ajouté aux articles réguliers.`;

/** Under « Ajouter aux articles réguliers », in the sheet of an article. */
export const makeRegularNote = (store: { label: string } | null) =>
  `Pour le retrouver chaque fois que vous faites le point, ${
    store ? `rangé à ${store.label}` : "sans magasin"
  }. Cette liste ne change pas.`;
