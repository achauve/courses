/**
 * Reading a shopping list pasted as text (ticket #136): one article per line,
 * as typed in a note or a to-do list. A pure function: text in, labels out.
 */
import { normalizeLabel } from "@/lib/model/labels";
import { LABEL_MAX_LENGTH, labelSchema } from "@/lib/model/schema";

/** At most this many articles in one import: the rest is said, not added. */
export const MAX_IMPORT_ITEMS = 100;

export type PastedList = {
  /** The articles to add, in the order of the text, each once. */
  labels: string[];
  /** Lines already checked (« - [x] … »): ignored. */
  checked: number;
  /** Lines longer than an article may be: neither added nor cut. */
  tooLong: number;
  /** Lines of an article already met higher in the text. */
  duplicates: number;
  /** Articles past `MAX_IMPORT_ITEMS`: not added. */
  overLimit: number;
};

/**
 * A bullet or a number at the start of a line: « - », « * », « • », « – »,
 * « — », « 1. », « 1) ». Followed by a space (or nothing), so that
 * « Coca-Cola », « 2 yaourts » or « 1,5 kg » and « 1.5 kg de farine » stay
 * as they are.
 */
const BULLET = /^(?:[-*•–—]|\d+[.)])(?:\s+|$)/u;
/** A box of a to-do list: « [ ] », « [x] », « [X] ». */
const BOX = /^\[([ xX])\](?:\s+|$)/;
/** A box drawn as a character: « ☐ » to buy, « ☑ », « ✓ », « ✔ » done. */
const SYMBOL_BOX = /^([☐☑✓✔])(?:\s+|$)/u;

/** What a line says once its bullet and its box are taken away. */
function readLine(line: string): { text: string; checked: boolean } {
  const rest = line.trim().replace(BULLET, "");
  const box = BOX.exec(rest);
  if (box) {
    return { text: rest.slice(box[0].length), checked: box[1] !== " " };
  }
  const symbol = SYMBOL_BOX.exec(rest);
  if (symbol) {
    return { text: rest.slice(symbol[0].length), checked: symbol[1] !== "☐" };
  }
  return { text: rest, checked: false };
}

export function readPastedList(text: string): PastedList {
  const result: PastedList = {
    labels: [],
    checked: 0,
    tooLong: 0,
    duplicates: 0,
    overLimit: 0,
  };
  const seen = new Set<string>();
  for (const line of text.split(/\r\n|\n|\r/)) {
    if (line.trim() === "") continue;
    const { text: rest, checked } = readLine(line);
    if (checked) {
      result.checked += 1;
      continue;
    }
    // Cleaned as an article typed by hand.
    const label = labelSchema.safeParse(rest);
    if (!label.success) {
      if (rest.trim().length > LABEL_MAX_LENGTH) result.tooLong += 1;
      continue;
    }
    const key = normalizeLabel(label.data);
    if (seen.has(key)) {
      result.duplicates += 1;
      continue;
    }
    seen.add(key);
    if (result.labels.length < MAX_IMPORT_ITEMS) {
      result.labels.push(label.data);
    } else {
      result.overLimit += 1;
    }
  }
  return result;
}
