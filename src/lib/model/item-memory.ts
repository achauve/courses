/**
 * The memory of the articles typed by hand (ticket #139): every article the
 * household ever added to a list by hand, bought long ago or imported
 * (#136), offered again while a new one is typed. Nothing is stored for it:
 * the rows of the articles stay in the database once bought, so the memory
 * is read from them.
 */
import { normalizeLabel, searchKey } from "./labels";
import type { ShoppingItem } from "./schema";

/** At most this many suggestions under the field. */
export const MAX_SUGGESTIONS = 6;

/** One article of the memory: every row with the same label, merged. */
export interface RememberedItem {
  /** `normalizeLabel` of the label: what makes two rows the same article. */
  key: string;
  /** The label as last written. */
  label: string;
  /** `searchKey` of that label, computed once. */
  search: string;
  /** The store of the last row, as written (it may be deleted since). */
  storeId: string | null;
  /** How many times the article was added. */
  count: number;
}

/**
 * The articles typed by hand, from the rows of `shoppingItems`: the most
 * often added first, then the most recently added. An article deleted while
 * it was still to buy is left out: most often a typing error or a mistake.
 * One deleted once taken was bought, then cleared from its store (« Vider »,
 * ticket #162): it stays in the memory. A conflict copy is left out, a second
 * version of the same row.
 *
 * `addedAt` orders the rows in time. A row not sent yet has no `createdAt`
 * (the server writes it): it is newer than every row the server has.
 */
export function rememberItems(
  items: readonly ShoppingItem[],
  addedAt: (item: ShoppingItem) => number,
): RememberedItem[] {
  const memory = new Map<string, RememberedItem & { lastAt: number }>();
  for (const item of items) {
    if (item.kind !== "manual" || item.label === null) continue;
    if (item.conflictOf !== null) continue;
    if (item.deletedAt !== null && !item.checked) continue;
    const key = normalizeLabel(item.label);
    if (key === "") continue;
    const at = addedAt(item);
    const known = memory.get(key);
    if (known === undefined) {
      memory.set(key, {
        key,
        label: item.label,
        search: "",
        storeId: item.storeId,
        count: 1,
        lastAt: at,
      });
      continue;
    }
    known.count += 1;
    if (at > known.lastAt) {
      known.lastAt = at;
      known.label = item.label;
      known.storeId = item.storeId;
    }
  }
  return [...memory.values()]
    .sort((a, b) => b.count - a.count || b.lastAt - a.lastAt)
    .map(({ key, label, storeId, count }) => ({
      key,
      label,
      search: searchKey(label),
      storeId,
      count,
    }));
}

/**
 * The articles to offer for what is typed, without case nor accents: those
 * with a word starting with it first, then those that hold it elsewhere, each
 * group in the order of the memory. Nothing while nothing is typed. An
 * article whose key is in `listed` (still to buy in the list) is not offered:
 * adding it would only merge it into that line.
 */
export function suggestItems(
  memory: readonly RememberedItem[],
  typed: string,
  listed: ReadonlySet<string>,
  limit = MAX_SUGGESTIONS,
): RememberedItem[] {
  const query = searchKey(typed);
  if (query === "") return [];
  const atWordStart: RememberedItem[] = [];
  const elsewhere: RememberedItem[] = [];
  for (const item of memory) {
    if (listed.has(item.key)) continue;
    const place = matchPlace(item.search, query);
    if (place === "word") {
      atWordStart.push(item);
      // The first ones in the memory's order are the best of their group.
      if (atWordStart.length === limit) break;
    } else if (place === "inside" && elsewhere.length < limit) {
      elsewhere.push(item);
    }
  }
  return [...atWordStart, ...elsewhere].slice(0, limit);
}

/** Where `query` is in `key`: at the start of a word, inside one, or not. */
function matchPlace(key: string, query: string): "word" | "inside" | null {
  let found: "inside" | null = null;
  for (
    let index = key.indexOf(query);
    index !== -1;
    index = key.indexOf(query, index + 1)
  ) {
    if (index === 0 || !/[\p{L}\p{N}]/u.test(key[index - 1]!)) return "word";
    found = "inside";
  }
  return found;
}
