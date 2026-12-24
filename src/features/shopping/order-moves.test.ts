import { describe, expect, it } from "vitest";

import {
  arrangementOf,
  moveTo,
  step,
  withMove,
  writtenOrder,
  zoneChanges,
} from "./order-moves";

const line = (key: string, state: "toBuy" | "later" | "taken" = "toBuy") => ({
  key,
  labelKey: key.toLowerCase(),
  checked: state === "taken",
  notUrgent: state === "later",
});

// Fictitious labels.
const LINES = [
  line("Ail"),
  line("Beurre", "taken"),
  line("Café"),
  line("Dattes", "later"),
  line("Épices"),
  line("Farine", "later"),
];

describe("the moves of the mode « Ordonner » (ticket #138)", () => {
  it("shows the articles to buy, then « Pas urgent », without the taken ones", () => {
    expect(arrangementOf(LINES)).toEqual({
      toBuy: ["Ail", "Café", "Épices"],
      later: ["Dattes", "Farine"],
    });
  });

  it("moves a line up and down in its section", () => {
    const start = arrangementOf(LINES);
    expect(step(start, "Café", "up")).toEqual({
      toBuy: ["Café", "Ail", "Épices"],
      later: ["Dattes", "Farine"],
    });
    expect(step(start, "Dattes", "down")?.later).toEqual(["Farine", "Dattes"]);
    expect(step(start, "Ail", "up")).toBeNull();
    expect(step(start, "Farine", "down")).toBeNull();
  });

  it("under the last article to buy, goes « Pas urgent »; above the first « Pas urgent », comes back", () => {
    const start = arrangementOf(LINES);
    expect(step(start, "Épices", "down")).toEqual({
      toBuy: ["Ail", "Café"],
      later: ["Épices", "Dattes", "Farine"],
    });
    expect(step(start, "Dattes", "up")).toEqual({
      toBuy: ["Ail", "Café", "Épices", "Dattes"],
      later: ["Farine"],
    });
  });

  it("goes to the first or last place of its section", () => {
    const start = arrangementOf(LINES);
    expect(step(start, "Épices", "first")?.toBuy).toEqual([
      "Épices",
      "Ail",
      "Café",
    ]);
    expect(step(start, "Ail", "last")?.toBuy).toEqual([
      "Café",
      "Épices",
      "Ail",
    ]);
    expect(step(start, "Farine", "last")).toBeNull();
  });

  it("drops a line into an empty « Pas urgent »", () => {
    const start = { toBuy: ["Ail", "Café"], later: [] };
    expect(moveTo(start, "Ail", "later", 0)).toEqual({
      toBuy: ["Café"],
      later: ["Ail"],
    });
  });

  it("writes every line, the taken ones in their slots, as shown", () => {
    const after = step(arrangementOf(LINES), "Épices", "first")!;
    expect(writtenOrder(LINES, after)).toEqual([
      "épices",
      "beurre",
      "ail",
      "café",
      "dattes",
      "farine",
    ]);
  });

  it("says which lines changed section", () => {
    const start = arrangementOf(LINES);
    const after = step(step(start, "Épices", "down")!, "Dattes", "up");
    expect(after).not.toBeNull();
    expect(zoneChanges(start, after!)).toEqual([
      { key: "Épices", notUrgent: true },
    ]);
    const back = step(start, "Dattes", "up")!;
    expect(zoneChanges(start, back)).toEqual([
      { key: "Dattes", notUrgent: false },
    ]);
  });

  describe("a move made while the list changes (ticket #195)", () => {
    const made = (toBuy: string, later = "") => ({
      toBuy: [...toBuy],
      later: [...later],
    });
    it.each([
      { what: "nothing", now: made("ABCDK"), then: made("ABKCD") },
      { what: "the line above went", now: made("ACDK"), then: made("AKCD") },
      { what: "the line above moved", now: made("BACDK"), then: made("BKACD") },
      { what: "a line was added", now: made("ABCDKN"), then: made("ABKCDN") },
      { what: "all above went", now: made("CDK"), then: made("KCD") },
      { what: "the line itself went", now: made("ABCD"), then: made("ABCD") },
      {
        what: "it changed section",
        now: made("ABCD", "K"),
        then: made("ABKCD"),
      },
    ])("puts the line under the same one: $what", ({ now, then }) => {
      expect(withMove(now, { key: "K", made: made("ABKCD") })).toEqual(then);
    });

    it("keeps a first line first, and a last one last", () => {
      const now = made("NABKCM");
      expect(withMove(now, { key: "K", made: made("KABC") })).toEqual(
        made("KNABCM"),
      );
      expect(withMove(now, { key: "K", made: made("ABCK") })).toEqual(
        made("NABCMK"),
      );
    });

    it("puts it in a section left empty", () => {
      expect(withMove(made("AK"), { key: "K", made: made("A", "BK") })).toEqual(
        made("A", "K"),
      );
    });

    it("changes nothing the second time", () => {
      const move = { key: "K", made: made("ABKCD") };
      const once = withMove(made("DCBAK"), move);
      expect(withMove(once, move)).toEqual(once);
    });
  });
});
