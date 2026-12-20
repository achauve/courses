/**
 * Comparison key of a label. Two labels with the same key are "identical":
 * the shopping list merges them into a single line. Case, surrounding and
 * repeated spaces and Unicode compatibility forms are ignored; accents are
 * significant.
 */
export function normalizeLabel(label: string): string {
  return label
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLocaleLowerCase("fr");
}
