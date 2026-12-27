import { describe, expect, it } from "vitest";

import type { ShoppingLineView } from "@/lib/local-db/hooks";

import {
  addRegularLabel,
  checkState,
  clearedMessage,
  clearTakenLabel,
  dishLineLabel,
  dishesLabel,
  emptyStoresLabel,
  importButtonLabel,
  importCountLabel,
  importedMessage,
  importNotes,
  lineMeta,
  listCountLabel,
  madeRegularMessage,
  makeRegularNote,
  mealLabel,
  movedMessage,
  regularAddedMessage,
  regularCountLabel,
  sheetSubtitle,
} from "./shopping-text";

let seq = 0;
const source = (dishName: string, checked = false, mealDishId?: string) => ({
  kind: "planned" as const,
  itemId: `item-${(seq += 1)}`,
  mealDishId: mealDishId ?? `meal-${seq}`,
  dishIngredientId: `ingredient-${seq}`,
  dishId: dishName,
  dishName,
  date: "2026-12-23",
  slot: "lunch" as const,
  checked,
  notUrgent: false,
});

/** A planned dish without ingredient: the line is the dish itself. */
const dish = (date: string, slot: "lunch" | "dinner", checked = false) => ({
  kind: "dish" as const,
  itemId: `dish-${(seq += 1)}`,
  mealDishId: `meal-${seq}`,
  dishId: "lasagna",
  dishName: "Lasagnes",
  date,
  slot,
  checked,
  notUrgent: false,
});

const line = (
  sources: ShoppingLineView["sources"],
  extra: Partial<ShoppingLineView> = {},
): ShoppingLineView => ({
  key: "k",
  label: "Œufs",
  storeId: null,
  checked: sources.every((item) => item.checked),
  notUrgent: false,
  labelKey: "œufs",
  position: null,
  addedRank: 0,
  conflictOf: null,
  sources,
  pending: false,
  usualStoreId: null,
  movedFrom: null,
  manualItem: null,
  ...extra,
});

describe("the line of an article", () => {
  it("names its dishes", () => {
    expect(dishesLabel(line([source("Quiche lorraine")]))).toBe(
      "Quiche lorraine",
    );
    expect(
      dishesLabel(line([source("Salade verte"), source("Salade verte")])),
    ).toBe("Salade verte · 2 repas");
    expect(
      dishesLabel(
        line([
          source("Gratin"),
          source("Soupe"),
          source("Gratin"),
          source("Quiche"),
        ]),
      ),
    ).toBe("3 plats · Gratin, Soupe, Quiche");
  });

  it("says what is left when it is checked in part", () => {
    const eggs = line([
      source("Quiche lorraine", true),
      source("Omelette aux champignons"),
    ]);
    expect(checkState(eggs)).toBe("mixed");
    expect(lineMeta(eggs)).toEqual([
      "Reste pour Omelette aux champignons · déjà pris pour Quiche lorraine",
    ]);
    expect(lineMeta({ ...eggs, movedFrom: { store: null } })).toEqual([
      "Reste pour Omelette aux champignons · déjà pris pour Quiche lorraine",
      "Déplacé, d’habitude sans magasin",
    ]);
  });

  it("says where it was moved from, or that it was typed by hand", () => {
    expect(
      lineMeta(
        line([source("Omelette")], {
          movedFrom: { store: { label: "Magasin bio" } as never },
        }),
      ),
    ).toEqual(["Déplacé depuis Magasin bio"]);
    expect(
      lineMeta(
        line([
          { kind: "manual", itemId: "m", checked: false, notUrgent: false },
        ]),
      ),
    ).toEqual(["Ajouté à la main"]);
  });

  it("is checked, not checked, or checked in part", () => {
    expect(checkState(line([source("A", true)]))).toBe(true);
    expect(checkState(line([source("A")]))).toBe(false);
  });
});

describe("counts and sheet", () => {
  it("counts what is left to buy", () => {
    expect(listCountLabel(23, 45)).toBe("23 à acheter · 22 pris");
    expect(listCountLabel(0, 45)).toBe("45 articles, tous pris");
    expect(listCountLabel(0, 0)).toBe("Rien à acheter");
  });

  it("titles the sheet and names the meals", () => {
    expect(
      sheetSubtitle(line([source("Quiche"), source("Omelette")]), {
        label: "Magasin bio",
      }),
    ).toBe("Magasin bio · 2 plats");
    expect(mealLabel("2026-12-23", "dinner")).toBe("Dîner de mercredi 23");
    expect(movedMessage("Œufs", { label: "Marché" })).toBe(
      "«\u00a0Œufs\u00a0» déplacé vers Marché, pour cette fois.",
    );
  });
});

describe("the line of a dish without ingredient", () => {
  const lasagna = (sources: ShoppingLineView["sources"], extra = {}) =>
    line(sources, { label: "Lasagnes", ...extra });

  it("reads as a dish to plan, with its meal, never its name again", () => {
    const single = lasagna([dish("2026-12-22", "dinner")]);
    expect(dishLineLabel(single)).toBe("Plat à prévoir · Dîner de mardi 22");
    expect(lineMeta(single)).toEqual(["Plat à prévoir · Dîner de mardi 22"]);
    expect(
      lineMeta(
        lasagna([dish("2026-12-22", "dinner"), dish("2026-12-24", "lunch")]),
      ),
    ).toEqual(["Plat à prévoir · 2 repas"]);
    expect(sheetSubtitle(single, null)).toBe("Sans magasin · 1 plat");
  });

  it("still says it is a dish once moved", () => {
    expect(
      lineMeta(
        lasagna([dish("2026-12-22", "dinner")], {
          movedFrom: { store: null },
        }),
      ),
    ).toEqual([
      "Déplacé, d’habitude sans magasin",
      "Plat à prévoir · Dîner de mardi 22",
    ]);
  });

  it("says which meals are left when it is checked in part", () => {
    const partly = lasagna([
      dish("2026-12-22", "dinner", true),
      dish("2026-12-24", "lunch"),
    ]);
    expect(checkState(partly)).toBe("mixed");
    expect(lineMeta(partly)).toEqual([
      "Reste pour le déjeuner de jeudi · déjà pris pour le dîner de mardi",
    ]);
  });

  it("lists both when merged with an article typed by hand", () => {
    expect(
      lineMeta(
        lasagna([
          dish("2026-12-22", "dinner"),
          { kind: "manual", itemId: "m", checked: false, notUrgent: false },
        ]),
      ),
    ).toEqual(["Plat à prévoir · Dîner de mardi 22"]);
  });
});

describe("the words of an import (ticket #136)", () => {
  it("counts the articles, in the preview and on the button", () => {
    expect([0, 1, 12].map(importCountLabel)).toEqual([
      "Aucun article à importer",
      "1 article à importer",
      "12 articles à importer",
    ]);
    expect([0, 1, 12].map(importButtonLabel)).toEqual([
      "Importer",
      "Importer 1 article",
      "Importer 12 articles",
    ]);
  });

  it("says each kind of line left out, only when there is one", () => {
    expect(
      importNotes({ checked: 0, tooLong: 0, duplicates: 0, overLimit: 0 }),
    ).toEqual([]);
    expect(
      importNotes({ checked: 1, tooLong: 1, duplicates: 1, overLimit: 1 }),
    ).toEqual([
      "1 ligne cochée ignorée",
      "1 ligne trop longue (plus de 120 caractères), non importée",
      "1 doublon réuni",
      "100 articles au plus par import : 1 ligne de plus non importée",
    ]);
    expect(
      importNotes({ checked: 2, tooLong: 3, duplicates: 4, overLimit: 5 }),
    ).toEqual([
      "2 lignes cochées ignorées",
      "3 lignes trop longues (plus de 120 caractères), non importées",
      "4 doublons réunis",
      "100 articles au plus par import : 5 lignes de plus non importées",
    ]);
  });

  it("tells where the articles went", () => {
    expect(importedMessage(12, { label: "Boulangerie" })).toBe(
      "12 articles ajoutés à Boulangerie.",
    );
    expect(importedMessage(1, null)).toBe("1 article ajouté, sans magasin.");
  });
});

describe("« Vider » (ticket #162)", () => {
  it("names the store of the button, or none", () => {
    expect(clearTakenLabel({ label: "Marché" })).toBe(
      "Vider les articles pris de Marché",
    );
    expect(clearTakenLabel(null)).toBe("Vider les articles pris sans magasin");
  });

  it("says how many articles went, and from where", () => {
    expect(clearedMessage(3, { label: "Marché" })).toBe(
      "3 articles pris retirés de Marché.",
    );
    expect(clearedMessage(1, { label: "Marché" })).toBe(
      "1 article pris retiré de Marché.",
    );
    expect(clearedMessage(2, null)).toBe(
      "2 articles pris sans magasin retirés.",
    );
    expect(clearedMessage(1, null)).toBe("1 article pris sans magasin retiré.");
  });
});

describe("the regular items (ticket #164)", () => {
  it("counts them on the button, for screen readers and once added", () => {
    expect([0, 1, 4].map(addRegularLabel)).toEqual([
      "Ajouter",
      "Ajouter 1 article",
      "Ajouter 4 articles",
    ]);
    expect([0, 1, 4].map(regularCountLabel)).toEqual([
      "Aucun article coché",
      "1 article coché",
      "4 articles cochés",
    ]);
    expect([1, 4].map(regularAddedMessage)).toEqual([
      "1 article ajouté à la liste.",
      "4 articles ajoutés à la liste.",
    ]);
  });

  it("says where an article made regular goes", () => {
    expect(madeRegularMessage("Sel").replace(/\s/g, " ")).toBe(
      "« Sel » ajouté aux articles réguliers.",
    );
    expect(makeRegularNote({ label: "Marché" })).toBe(
      "Pour le retrouver chaque fois que vous faites le point, rangé à Marché. Cette liste ne change pas.",
    );
    expect(makeRegularNote(null)).toContain("le point, sans magasin. Cette");
  });
});

describe("emptyStoresLabel", () => {
  it("names the stores without any article (ticket #276)", () => {
    expect(emptyStoresLabel(["Boulangerie"])).toBe(
      "Aucun article pour Boulangerie.",
    );
    expect(emptyStoresLabel(["Boulangerie", "Caviste", "Primeur"])).toBe(
      "Aucun article pour Boulangerie, Caviste et Primeur.",
    );
  });
});
