import { describe, expect, it } from "vitest";

import {
  addedText,
  removedText,
  takenLabel,
  takenText,
} from "./regular-item-text";

const items = [
  { id: "a", label: "Lait" },
  { id: "b", label: "Pâte", copies: [{ id: "c", label: "Pâte à pizza" }] },
  { id: "d", label: "Lait" },
];

describe("regular items wording", () => {
  it("quotes the name of the article", () => {
    expect(takenText("Lait")).toBe(
      "«\u00a0Lait\u00a0» est déjà dans vos articles réguliers.",
    );
    expect(addedText("Miel")).toBe(
      "«\u00a0Miel\u00a0» ajouté à la fin de la liste.",
    );
    expect(removedText("Lessive")).toBe(
      "«\u00a0Lessive\u00a0» supprimé des articles réguliers.",
    );
  });

  it("finds the article that has a name, case and spaces aside, accents counted", () => {
    expect(takenLabel(" lait ", items)).toBe("Lait");
    expect(takenLabel("Pâté", items)).toBeNull();
    // A version still to be sorted has its name too.
    expect(takenLabel("pâte à pizza", items)).toBe("Pâte à pizza");
  });

  it("never refuses an article its own name, even when another has it", () => {
    expect(takenLabel("LAIT", items, items[0])).toBeNull();
    expect(takenLabel("pâte", items, items[0])).toBe("Pâte");
  });
});
