/** Wording of the regular items screen, kept apart from the components. */
import type { RegularItem } from "@/lib/model/schema";
import { normalizeLabel } from "@/lib/model/labels";
import { quoted } from "@/lib/quote";

export const NAME_MISSING = "Donnez un nom à l’article.";

/** « « Lait » est déjà dans vos articles réguliers. » */
export function takenText(label: string): string {
  return `${quoted(label)} est déjà dans vos articles réguliers.`;
}

/** « « Miel » ajouté à la fin de la liste. » */
export function addedText(label: string): string {
  return `${quoted(label)} ajouté à la fin de la liste.`;
}

/** « « Lessive » supprimé des articles réguliers. » */
export function removedText(label: string): string {
  return `${quoted(label)} supprimé des articles réguliers.`;
}

type Named = Pick<RegularItem, "id" | "label"> & { copies?: readonly Named[] };

/**
 * The label of the article that already has this name (case and spaces aside,
 * accents counted, like the lines of the shopping list), or null. An article
 * that keeps its name (`own`) is never refused, even when another one has it
 * too: renamed on a phone while it was created on the other.
 */
export function takenLabel(
  label: string,
  items: readonly Named[],
  own?: Named,
): string | null {
  const key = normalizeLabel(label);
  if (own !== undefined && normalizeLabel(own.label) === key) return null;
  return (
    items
      .flatMap((item) => [item, ...(item.copies ?? [])])
      .find((item) => item.id !== own?.id && normalizeLabel(item.label) === key)
      ?.label ?? null
  );
}
