/**
 * Words of the articles offered under « Ajouter un article » (ticket #139).
 */

/** Name of the list of articles offered. */
export const SUGGESTIONS_LABEL = "Articles déjà ajoutés";

/** Said when the suggestions show or change: « 3 suggestions ». */
export const suggestionCount = (count: number) =>
  count === 1 ? "1 suggestion" : `${count} suggestions`;

/** An article offered, with the store it goes to: « Lessive, Supermarché ». */
export const suggestionName = (
  label: string,
  store: { label: string } | null,
) => `${label}, ${store?.label ?? "sans magasin"}`;
