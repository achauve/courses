/**
 * « Noms proches », a cleanup filter of the table mode (ticket #108): the
 * dishes whose names look like duplicates, gathered in groups. The rule is
 * written in `docs/data-model.md`, « Noms proches ».
 *
 * The aim is to find the duplicates of a notebook typed by hand and imported
 * from old notes, without drowning the household in false matches: every
 * step below says what it lets through and what it keeps apart.
 */
import { normalizeLabel } from "@/lib/model/labels";

/**
 * Small words that carry no meaning of their own in a dish name: « Gratin de
 * courgettes » and « Gratin courgettes » are the same dish. « sans » is not
 * one of them: « Gâteau sans gluten » is not « Gâteau ».
 */
const STOP_WORDS = new Set([
  "a",
  "au",
  "aux",
  "avec",
  "d",
  "de",
  "des",
  "du",
  "en",
  "et",
  "l",
  "la",
  "le",
  "les",
  "un",
  "une",
]);

/** A shorter word than this takes no plural: « ri » is not « ris ». */
const PLURAL_MIN_LENGTH = 3;

/**
 * A word shorter than this must be spelled out: one letter apart is a typo in
 * « tartiflete », another dish in « moules » and « poules ».
 */
const TYPO_MIN_LENGTH = 7;

/**
 * A shorter name than this, in words, prolongs into another dish, not into a
 * duplicate: « Chili con carne » is not a second « Chili », « Salade niçoise »
 * not a second « Salade ». Measured on the household's notebook: one-word
 * names gave 37 of the 43 prolongations, 3 of them duplicates.
 */
const PROLONGED_MIN_WORDS = 2;

/**
 * A name that more than this many other names prolong is a family, not a
 * duplicate: « Tarte aux pommes » before eight different apple tarts would
 * gather them all. Its prolongations are then left apart; the other rules
 * still apply to it.
 */
export const FAMILY_SIZE = 3;

export interface Word {
  /** Lower case, accents kept: for the plural, « pâtes » is not « pâté ». */
  accented: string;
  /** Lower case, accents dropped: « creme » is « crème ». */
  plain: string;
}

/**
 * The words of a name, compared: lower case, ligatures spelled out, any
 * character that is not a letter or a digit read as a space, small words
 * dropped (all kept if the name has nothing else).
 */
export function nameWords(name: string): Word[] {
  const words = normalizeLabel(name)
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "")
    .map((accented) => ({
      accented,
      plain: accented.normalize("NFD").replace(/\p{Diacritic}/gu, ""),
    }));
  const meaningful = words.filter((word) => !STOP_WORDS.has(word.plain));
  return meaningful.length > 0 ? meaningful : words;
}

/** True if `long` is `short` with a final « s » or « x »: a plural. */
function isPluralOf(long: string, short: string): boolean {
  return (
    short.length >= PLURAL_MIN_LENGTH &&
    long.length === short.length + 1 &&
    long.startsWith(short) &&
    (long.endsWith("s") || long.endsWith("x"))
  );
}

/** True if one letter is added, removed or replaced between the two. */
function oneEditApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    start += 1;
  }
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  return endA - start <= 1 && endB - start <= 1;
}

/**
 * Two words are the same word: equal without accents, a plural of the other
 * with the same accents, or, for long words, one letter apart.
 *
 * Accents and plural never add up within one word: « Pâtes » is the plural of
 * « Pâte », but « Pâté », with the accents dropped, would become one too.
 */
function sameWord(a: Word, b: Word): boolean {
  return (
    a.plain === b.plain ||
    isPluralOf(a.accented, b.accented) ||
    isPluralOf(b.accented, a.accented) ||
    (a.plain.length >= TYPO_MIN_LENGTH &&
      b.plain.length >= TYPO_MIN_LENGTH &&
      oneEditApart(a.plain, b.plain))
  );
}

/** Each word of `a` matched with a different word of `b`, any order. */
function sameWordsAnyOrder(a: Word[], b: Word[]): boolean {
  if (a.length !== b.length) return false;
  const used = new Array<boolean>(b.length).fill(false);
  const match = (index: number): boolean => {
    if (index === a.length) return true;
    for (let other = 0; other < b.length; other += 1) {
      if (!used[other] && sameWord(a[index], b[other])) {
        used[other] = true;
        if (match(index + 1)) return true;
        used[other] = false;
      }
    }
    return false;
  };
  return match(0);
}

/**
 * True if the first words of `long` are the words of `short`, in order, and
 * `short` has two words at least.
 */
function startsWithWords(long: Word[], short: Word[]): boolean {
  return (
    short.length >= PROLONGED_MIN_WORDS &&
    short.length < long.length &&
    short.every((word, index) => sameWord(word, long[index]))
  );
}

/**
 * How two names are close:
 * - `same`: the same words in the same order (case, accents, punctuation,
 *   small words, plurals and a typo in a long word aside);
 * - `reordered`: the same words in another order, two words at least
 *   (« Curry de poulet » and « Poulet au curry »);
 * - `prolongs`: one name starts with all the words of the other, two words
 *   at least (« Gratin dauphinois de mamie » prolongs « Gratin dauphinois »,
 *   « Chili con carne » does not prolong « Chili »);
 * - `null`: not close.
 */
export type NameRelation = "same" | "reordered" | "prolongs";

export function nameRelation(a: Word[], b: Word[]): NameRelation | null {
  if (a.length === 0 || b.length === 0) return null;
  if (a.length === b.length) {
    if (a.every((word, index) => sameWord(word, b[index]))) return "same";
    return a.length >= 2 && sameWordsAnyOrder(a, b) ? "reordered" : null;
  }
  return startsWithWords(a, b) || startsWithWords(b, a) ? "prolongs" : null;
}

export interface SimilarNameGroup<T> {
  /** The name of the first dish: « Noms proches de « Gratin dauphinois » ». */
  title: string;
  /** Two dishes at least, in the order of the input. */
  dishes: T[];
}

/** A pair of close names, for the groups and for measuring the rule. */
export interface NameLink {
  /** Indexes in the input, `first < second`. */
  first: number;
  second: number;
  relation: NameRelation;
}

/** Every pair of close names, and how many names prolong each name. */
function closePairs(items: readonly { name: string }[]): {
  links: NameLink[];
  prolongedBy: number[];
  words: Word[][];
} {
  const words = items.map((item) => nameWords(item.name));
  const links: NameLink[] = [];
  const prolongedBy = new Array<number>(items.length).fill(0);
  for (let first = 0; first < items.length; first += 1) {
    for (let second = first + 1; second < items.length; second += 1) {
      const relation = nameRelation(words[first], words[second]);
      if (relation === null) continue;
      links.push({ first, second, relation });
      if (relation === "prolongs")
        prolongedBy[shorter(words, first, second)] += 1;
    }
  }
  return { links, prolongedBy, words };
}

function shorter(words: Word[][], first: number, second: number): number {
  return words[first].length < words[second].length ? first : second;
}

/**
 * The indexes in `items` of the family names: names that more than
 * `FAMILY_SIZE` other names prolong.
 */
export function familyNames(items: readonly { name: string }[]): number[] {
  return closePairs(items)
    .prolongedBy.map((count, index) => (count > FAMILY_SIZE ? index : -1))
    .filter((index) => index !== -1);
}

/**
 * The pairs of close names among `items`, without the prolongations of a
 * family name (see `FAMILY_SIZE`).
 */
export function nameLinks(items: readonly { name: string }[]): NameLink[] {
  const { links, prolongedBy, words } = closePairs(items);
  return links.filter(
    (link) =>
      link.relation !== "prolongs" ||
      prolongedBy[shorter(words, link.first, link.second)] <= FAMILY_SIZE,
  );
}

/**
 * The dishes of `items` whose names are close, in groups: two dishes are in
 * the same group if a chain of close names joins them. A dish is in one group
 * at most, a dish without a close name in none.
 *
 * Stable: for the same input, the same groups in the same order. The groups
 * follow the position of their first dish in `items`, and keep the order of
 * `items` inside (by name in the table).
 */
export function similarNameGroups<T extends { name: string }>(
  items: readonly T[],
): SimilarNameGroup<T>[] {
  const parent = items.map((_, index) => index);
  const root = (index: number): number => {
    let current = index;
    while (parent[current] !== current) {
      parent[current] = parent[parent[current]];
      current = parent[current];
    }
    return current;
  };
  for (const { first, second } of nameLinks(items)) {
    const a = root(first);
    const b = root(second);
    // The smaller index stays the root: the group keeps its first dish.
    if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
  }
  const members = new Map<number, T[]>();
  items.forEach((item, index) => {
    const group = root(index);
    members.set(group, [...(members.get(group) ?? []), item]);
  });
  return [...members.values()]
    .filter((dishes) => dishes.length >= 2)
    .map((dishes) => ({ title: dishes[0].name, dishes }));
}
