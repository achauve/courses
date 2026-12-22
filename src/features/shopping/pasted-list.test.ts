import { describe, expect, it } from "vitest";

import { LABEL_MAX_LENGTH } from "@/lib/model/schema";

import { MAX_IMPORT_ITEMS, readPastedList } from "./pasted-list";

const labels = (text: string) => readPastedList(text).labels;

describe("readPastedList", () => {
  it("reads one article per line, with either end of line, and skips blank lines", () => {
    expect(labels("Pain\nBeurre\r\nLait\n\n   \n\tŒufs  \n")).toEqual([
      "Pain",
      "Beurre",
      "Lait",
      "Œufs",
    ]);
  });

  it.each([
    ["- [ ] Pain", "Pain"],
    ["* [ ] Pain", "Pain"],
    ["[ ] Pain", "Pain"],
    ["☐ Pain", "Pain"],
    ["- Pain", "Pain"],
    ["* Pain", "Pain"],
    ["• Pain", "Pain"],
    ["– Pain", "Pain"],
    ["— Pain", "Pain"],
    ["1. Pain", "Pain"],
    ["12) Pain", "Pain"],
    ["  - [ ]   Pain  ", "Pain"],
  ])("takes the prefix away: « %s »", (line, label) => {
    expect(labels(line)).toEqual([label]);
  });

  it.each([
    "2 yaourts",
    "1,5 kg de farine",
    "1.5 kg de farine",
    "Coca-Cola",
    "-5 % sur les pâtes",
    "Thé vert - en vrac",
    "[x]ylophone",
  ])("keeps an article as it is: « %s »", (line) => {
    expect(labels(line)).toEqual([line]);
  });

  it.each([
    "- [x] Pain",
    "- [X] Pain",
    "[x] Pain",
    "* [x] Pain",
    "☑ Pain",
    "✓ Pain",
    "✔ Pain",
  ])("ignores and counts a line already checked: « %s »", (line) => {
    expect(readPastedList(line)).toMatchObject({ labels: [], checked: 1 });
  });

  it("ignores a line left empty once its prefix is taken away", () => {
    expect(readPastedList("- [ ] \n-\n1.\n☐")).toEqual({
      labels: [],
      checked: 0,
      tooLong: 0,
      duplicates: 0,
      overLimit: 0,
    });
  });

  it("neither adds nor cuts a line too long, and counts it", () => {
    const long = "a".repeat(LABEL_MAX_LENGTH + 1);
    const longest = "b".repeat(LABEL_MAX_LENGTH);
    expect(readPastedList(`- [ ] ${long}\n${longest}`)).toMatchObject({
      labels: [longest],
      tooLong: 1,
    });
  });

  it("adds the same article once, as it first comes", () => {
    expect(
      readPastedList(
        "Lait\n- [ ] lait \nPain\nLAIT\n  Pain   de mie\npain de mie",
      ),
    ).toMatchObject({
      labels: ["Lait", "Pain", "Pain   de mie"],
      duplicates: 3,
    });
  });

  it(`adds at most ${MAX_IMPORT_ITEMS} articles, and counts the others`, () => {
    const text = Array.from(
      { length: MAX_IMPORT_ITEMS + 5 },
      (_, index) => `Article ${index + 1}`,
    ).join("\n");
    const result = readPastedList(`${text}\nArticle ${MAX_IMPORT_ITEMS + 1}`);
    expect(result.labels).toHaveLength(MAX_IMPORT_ITEMS);
    expect(result.labels.at(-1)).toBe(`Article ${MAX_IMPORT_ITEMS}`);
    expect(result).toMatchObject({ overLimit: 5, duplicates: 1 });
  });

  it("reads a list as a note keeps it", () => {
    const text = [
      "Courses de la semaine",
      "- [ ] Farine",
      "- [x] Sucre",
      "- [ ] 2 yaourts",
      "",
      "* [ ] Beurre doux",
      "✓ Lait",
      "1. Œufs",
      "- [ ] farine",
      "• Coca-Cola",
      "   ",
    ].join("\n");
    expect(readPastedList(text)).toEqual({
      labels: [
        "Courses de la semaine",
        "Farine",
        "2 yaourts",
        "Beurre doux",
        "Œufs",
        "Coca-Cola",
      ],
      checked: 2,
      tooLong: 0,
      duplicates: 1,
      overLimit: 0,
    });
  });
});
