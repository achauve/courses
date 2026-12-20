import { describe, expect, it } from "vitest";

import type { ShoppingLineView } from "@/lib/local-db/hooks";

import {
  checkState,
  dishesLabel,
  lineMeta,
  listCountLabel,
  mealLabel,
  movedMessage,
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
});

const line = (
  sources: ShoppingLineView["sources"],
  extra: Partial<ShoppingLineView> = {},
): ShoppingLineView => ({
  key: "k",
  label: "Œufs",
  storeId: null,
  checked: sources.every((item) => item.checked),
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
      lineMeta(line([{ kind: "manual", itemId: "m", checked: false }])),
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
      "« Œufs » déplacé vers Marché, pour cette fois.",
    );
  });
});
