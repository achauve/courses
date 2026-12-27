/**
 * Texts of « Pas urgent » and of the order of the articles of a store
 * (ticket #138), as `design/README.md` gives them (ticket #137).
 */

import { quoted } from "@/lib/quote";

const plural = (count: number, one: string, many: string) =>
  count === 1 ? one : many;

/** « Pas urgent · 3 », the heading of the section. */
export const laterLabel = (count: number) => `Pas urgent · ${count}`;

/** The names of what is folded, cut at the end of the line. */
export const linesPreview = (lines: readonly { label: string }[]) =>
  lines.map(({ label }) => label).join(", ");

/** « 1 pas urgent », in a store where nothing else is left to buy. */
export const notUrgentCountLabel = (count: number) =>
  `${count} ${plural(count, "pas urgent", "pas urgents")}`;

/**
 * Under the title: « 20 à acheter », « 5 pas urgents », « 21 pris », each in
 * one piece; « pas urgents » is left out at zero.
 */
export function listCounts(
  toBuy: number,
  notUrgent: number,
  taken: number,
): string[] {
  return [
    `${toBuy} à acheter`,
    ...(notUrgent > 0 ? [notUrgentCountLabel(notUrgent)] : []),
    `${taken} pris`,
  ];
}

/** The button « Remettre à acheter » of a line, for screen readers. */
export const backToBuyLabel = (label: string) =>
  `Remettre à acheter : ${label}`;

export const NOT_URGENT_ACTION = "Passer en pas urgent";
export const BACK_TO_BUY_ACTION = "Remettre à acheter";
export const NOT_URGENT_NOTE = `L’article attend en bas du magasin, sans compter dans ${quoted("à acheter")}. Pour cette liste seulement.`;
export const BACK_TO_BUY_NOTE =
  "Pas urgent pour cette liste seulement : la prochaine fois, l’article reviendra à acheter.";

/** « Moutarde passe en pas urgent, pour cette liste. », with « Annuler ». */
export const notUrgentMessage = (label: string) =>
  `${label} passe en pas urgent, pour cette liste.`;

/** Plus rien d'urgent, mais des articles pas urgents. */
export const NOTHING_URGENT_TITLE = "Rien d’urgent";
export const nothingUrgentText = (count: number) =>
  `Il reste ${count} ${plural(count, "article pas urgent", "articles pas urgents")}.`;
export const SHOW_NOT_URGENT = "Voir les articles pas urgents";

// --- Ordonner ----------------------------------------------------------------

export const ORDER_ACTION = "Ordonner";
export const orderButtonLabel = (store: string) =>
  `Ordonner les articles, ${store}`;
export const orderingTitle = (store: string) => `Ordre · ${store}`;
export const DONE_ACTION = "Terminé";
export const ORDER_HINT =
  "Glissez un article par sa poignée, ou touchez-la pour le monter ou le descendre. Cet ordre sera repris à vos prochaines courses dans ce magasin.";
export const gripLabel = (label: string) => `Déplacer ${label}`;
export const MOVE_UP = "Monter";
export const MOVE_DOWN = "Descendre";
export const DROPZONE_TEXT = "Glissez ici ce qui peut attendre";
export const dropzoneOverText = (label: string) =>
  `Lâchez : ${quoted(label)} passe en pas urgent`;
export const takenHiddenNote = (count: number) =>
  `Pris · ${count} : cachés pendant le rangement, ils gardent leur place.`;
export const RESET_ACTION = "Revenir à l’ordre d’ajout";
export const addedOrderMessage = (store: string) =>
  `Ordre d’ajout pour ${store}.`;
export const orderKeptMessage = (store: string) =>
  `Ordre retenu pour ${store}.`;

/** « première », « 2e », « 3e »… */
export const ordinal = (place: number) =>
  place === 1 ? "première" : `${place}e`;

const placeText = (place: number, total: number) =>
  `${ordinal(place)} place sur ${total}`;

/** What the `role="status"` region says, step by step. */
export const announce = {
  grabbed: (label: string, place: number, total: number) =>
    `${quoted(label)} saisi, ${placeText(place, total)}. Flèches pour déplacer, Espace pour poser, Échap pour annuler.`,
  moved: (label: string, place: number, total: number) =>
    `${label}, ${placeText(place, total)}.`,
  notUrgent: (label: string) => `${label} passe en pas urgent.`,
  backToBuy: (label: string) => `${label} revient à acheter.`,
  dropped: (label: string, place: number, total: number) =>
    `${label} posé, ${placeText(place, total)}.`,
  cancelled: (label: string) => `${label} remis à sa place.`,
};

export const ORDER_FAILED = "L’ordre n’a pas pu être enregistré. Réessayez.";
export const NOT_URGENT_FAILED =
  "L’article n’a pas pu changer de section. Réessayez.";
