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

/**
 * Search key of a label: `normalizeLabel` without the accents and with the
 * ligatures spelled out, so that "oeuf" finds "Œufs" and "pate" finds
 * "Pâtes". Only for searching: identity keeps the accents.
 */
export function searchKey(label: string): string {
  return normalizeLabel(label)
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
}
