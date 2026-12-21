import { describe, expect, it } from "vitest";

import {
  FAMILY_SIZE,
  familyNames,
  nameLinks,
  nameRelation,
  nameWords,
  similarNameGroups,
} from "./similar-names";

const relation = (a: string, b: string) =>
  nameRelation(nameWords(a), nameWords(b));

const names = (...list: string[]) => list.map((name) => ({ name }));

const groupNames = (list: string[]) =>
  similarNameGroups(names(...list)).map((group) => ({
    title: group.title,
    dishes: group.dishes.map((dish) => dish.name),
  }));

describe("the words of a name", () => {
  it("drops case, punctuation, ligatures and small words", () => {
    expect(nameWords("  Œufs  cocotte, à l'estragon ! ")).toEqual([
      { accented: "oeufs", plain: "oeufs" },
      { accented: "cocotte", plain: "cocotte" },
      { accented: "estragon", plain: "estragon" },
    ]);
  });

  it("keeps the small words of a name made of nothing else", () => {
    expect(nameWords("Le de").map((word) => word.plain)).toEqual(["le", "de"]);
  });

  it("finds no word in a name made of punctuation", () => {
    expect(nameWords("— ?")).toEqual([]);
    expect(relation("— ?", "…")).toBeNull();
  });
});

describe("close names", () => {
  it("matches an exact duplicate", () => {
    expect(relation("Gratin dauphinois", "Gratin dauphinois")).toBe("same");
  });

  it("ignores the case and the spaces", () => {
    expect(relation("gratin  DAUPHINOIS ", "Gratin dauphinois")).toBe("same");
  });

  it("ignores the accents", () => {
    expect(relation("Creme brulee", "Crème brûlée")).toBe("same");
    expect(relation("Oeufs poches", "Œufs pochés")).toBe("same");
  });

  it("ignores the punctuation", () => {
    expect(relation("Croque-monsieur", "Croque monsieur")).toBe("same");
    expect(relation("Pâtes à l'ail", "Pâtes à l’ail.")).toBe("same");
  });

  it("ignores the small words", () => {
    expect(relation("Gratin de courgettes", "Gratin courgettes")).toBe("same");
    expect(relation("Tarte aux pommes", "Tarte pommes")).toBe("same");
  });

  it("matches a plural in s or x", () => {
    expect(relation("Lasagne", "Lasagnes")).toBe("same");
    expect(relation("Chou farci", "Choux farcis")).toBe("same");
    expect(relation("Gâteau au yaourt", "Gâteaux au yaourt")).toBe("same");
  });

  it("matches a typo in a long word", () => {
    expect(relation("Tartiflete", "Tartiflette")).toBe("same");
    expect(relation("Blanquette de veau", "Blanquete de veau")).toBe("same");
  });

  it("matches the same words in another order", () => {
    expect(relation("Curry de poulet", "Poulet au curry")).toBe("reordered");
  });

  it("matches a name that prolongs the other", () => {
    expect(relation("Gratin dauphinois", "Gratin dauphinois de mamie")).toBe(
      "prolongs",
    );
    expect(relation("Tarte aux pommes fine", "Tarte pommes")).toBe("prolongs");
  });

  describe("keeps the false friends apart", () => {
    it("pâté is not the plural of pâte", () => {
      expect(relation("Pâté", "Pâtes")).toBeNull();
      expect(relation("Pâte", "Pâtes")).toBe("same");
    });

    it("a word that only starts like another", () => {
      expect(relation("Tarte", "Tartare")).toBeNull();
      expect(relation("Riz", "Risotto")).toBeNull();
    });

    it("one letter apart in a short word", () => {
      expect(relation("Moules frites", "Poules frites")).toBeNull();
      expect(relation("Riz", "Ris")).toBeNull();
    });

    it("two letters apart in a long word", () => {
      expect(relation("Bœuf bourguignon", "Bœuf bourguignonne")).toBeNull();
    });

    it("a word added at the start, or in the middle", () => {
      expect(
        relation("Gratin dauphinois", "Vrai gratin dauphinois"),
      ).toBeNull();
      expect(relation("Poulet curry", "Poulet coco curry")).toBeNull();
    });

    it("« sans », which changes the dish", () => {
      expect(relation("Gâteau sans gluten", "Gâteau gluten")).toBeNull();
    });

    it("a generic name of one word and a precise dish", () => {
      expect(relation("Chili", "Chili con carne")).toBeNull();
      expect(relation("Salade", "Salade niçoise")).toBeNull();
      expect(relation("Gâteau sans gluten", "Gâteau")).toBeNull();
      // A name of one word stays close to the same word.
      expect(relation("Salade", "Salades")).toBe("same");
    });

    it("a single word in another order is no order at all", () => {
      expect(relation("Soupe", "Salade")).toBeNull();
    });
  });
});

describe("groups of close names", () => {
  it("gathers the close names under the name of the first dish", () => {
    expect(
      groupNames([
        "Chili",
        "Chili con carne",
        "Crème brûlée",
        "Creme brulee",
        "Gratin dauphinois",
        "Gratin dauphinois de mamie",
        "Tartare",
        "Tarte",
      ]),
    ).toEqual([
      { title: "Crème brûlée", dishes: ["Crème brûlée", "Creme brulee"] },
      {
        title: "Gratin dauphinois",
        dishes: ["Gratin dauphinois", "Gratin dauphinois de mamie"],
      },
    ]);
  });

  it("puts a dish in one group only, joined by a chain of close names", () => {
    expect(
      groupNames(["Poulet curry", "Poulet curry coco", "Curry de poulet"]),
    ).toEqual([
      {
        title: "Poulet curry",
        dishes: ["Poulet curry", "Poulet curry coco", "Curry de poulet"],
      },
    ]);
  });

  it("keeps a family name apart from its many prolongations", () => {
    const tarts = [
      "Tarte aux pommes caramélisées",
      "Tarte aux pommes de mamie",
      "Tarte aux pommes fine",
      "Tarte aux pommes rapide",
    ];
    expect(tarts).toHaveLength(FAMILY_SIZE + 1);
    expect(groupNames(["Tarte aux pommes", ...tarts])).toEqual([]);
    expect(familyNames(names("Tarte aux pommes", ...tarts))).toEqual([0]);
    // Up to FAMILY_SIZE prolongations, the short name is still a duplicate.
    expect(groupNames(["Tarte aux pommes", ...tarts.slice(1)])).toEqual([
      {
        title: "Tarte aux pommes",
        dishes: ["Tarte aux pommes", ...tarts.slice(1)],
      },
    ]);
  });

  it("still gathers the duplicates inside a family", () => {
    expect(
      groupNames([
        "Tarte aux pommes",
        "Tarte aux pommes caramélisées",
        "Tarte aux pommes de mamie",
        "Tarte aux pommes fine",
        "Tarte aux pommes rapide",
        "Tartes aux pommes fines",
      ]),
    ).toEqual([
      {
        title: "Tarte aux pommes fine",
        dishes: ["Tarte aux pommes fine", "Tartes aux pommes fines"],
      },
    ]);
  });

  it("is stable: the same input gives the same groups, in the same order", () => {
    const list = [
      "Gratin dauphinois",
      "Lasagne",
      "Gratin dauphinois de mamie",
      "Lasagnes",
      "Gratin de pâtes",
    ];
    const first = groupNames(list);
    expect(first).toEqual([
      {
        title: "Gratin dauphinois",
        dishes: ["Gratin dauphinois", "Gratin dauphinois de mamie"],
      },
      { title: "Lasagne", dishes: ["Lasagne", "Lasagnes"] },
    ]);
    expect(groupNames(list)).toEqual(first);
  });

  it("keeps the items themselves, with their other fields", () => {
    const a = { id: "a", name: "Lasagne" };
    const b = { id: "b", name: "Lasagnes" };
    expect(similarNameGroups([a, b])).toEqual([
      { title: "Lasagne", dishes: [a, b] },
    ]);
  });

  it("finds nothing in an empty or lonely notebook", () => {
    expect(similarNameGroups([])).toEqual([]);
    expect(groupNames(["Lasagne"])).toEqual([]);
  });

  it("tells how each pair is close, for measuring the rule", () => {
    expect(
      nameLinks(
        names(
          "Gratin dauphinois",
          "Gratin dauphinois de mamie",
          "Gratins dauphinois de mamie",
        ),
      ),
    ).toEqual([
      { first: 0, second: 1, relation: "prolongs" },
      { first: 0, second: 2, relation: "prolongs" },
      { first: 1, second: 2, relation: "same" },
    ]);
  });
});
