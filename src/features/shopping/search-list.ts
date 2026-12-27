/**
 * Search of an article in the shopping list (ticket #274): what the screen
 * shows of the list it already has. Pure functions, nothing is read again nor
 * written.
 */
import type { ShoppingSection } from "@/lib/local-db/hooks";
import { searchKey } from "@/lib/model/labels";
import { quoted } from "@/lib/quote";

/** Whether there is something to search: spaces alone are not. */
export const isSearch = (query: string) => searchKey(query) !== "";

/**
 * The lines whose label contains the text, whatever the case and the accents,
 * in their store and in their order: to buy, « pas urgent » and taken alike. A
 * store without any is left out.
 */
export function searchSections(
  sections: ShoppingSection[],
  query: string,
): ShoppingSection[] {
  const key = searchKey(query);
  return sections
    .map((section) => ({
      ...section,
      lines: section.lines.filter((line) =>
        searchKey(line.label).includes(key),
      ),
    }))
    .filter((section) => section.lines.length > 0);
}

/** Beside the name of a store during a search: « 2 résultats ». */
export const resultsLabel = (count: number) =>
  count === 1 ? "1 résultat" : `${count} résultats`;

/** The whole search, read by screen readers. */
export const foundLabel = (count: number) =>
  count === 0
    ? "Aucun article trouvé"
    : count === 1
      ? "1 article trouvé"
      : `${count} articles trouvés`;

/** « Aucun article ne contient « pate » » */
export const nothingFoundTitle = (query: string) =>
  `Aucun article ne contient ${quoted(query.trim())}`;
