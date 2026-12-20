import { describe, expect, it } from "vitest";

import type { DayMeals } from "@/lib/local-db/queries";

import {
  capitalize,
  categoryCountLabel,
  conflictLabel,
  deletionConsequence,
  dishCountLabel,
  ingredientCountLabel,
  mealsWithDish,
  resultCountLabel,
} from "./dish-text";

describe("counts", () => {
  it("agrees with the number", () => {
    expect(ingredientCountLabel(0)).toBe("Aucun ingrédient");
    expect(ingredientCountLabel(1)).toBe("1 ingrédient");
    expect(ingredientCountLabel(6)).toBe("6 ingrédients");
    expect(dishCountLabel(1)).toBe("1 plat");
    expect(dishCountLabel(15)).toBe("15 plats");
    expect(categoryCountLabel(1)).toBe("1 catégorie");
    expect(categoryCountLabel(5)).toBe("5 catégories");
  });

  it("says what a search leaves of the list", () => {
    expect(resultCountLabel(3, 15)).toBe("3 plats sur 15");
    expect(resultCountLabel(1, 15)).toBe("1 plat sur 15");
  });
});

describe("capitalize", () => {
  it("puts a capital on the first letter only", () => {
    expect(capitalize(" tajine d’agneau ")).toBe("Tajine d’agneau");
    expect(capitalize("œufs mimosa")).toBe("Œufs mimosa");
  });
});

describe("conflictLabel", () => {
  const at = "2026-12-18T18:42:00.000Z";
  const timeZone = "Europe/Paris";

  it("is null for a row without conflict", () => {
    expect(conflictLabel({ conflictKind: null, conflictAt: null })).toBeNull();
  });

  it("names the author and the time of the version set aside", () => {
    expect(
      conflictLabel(
        { conflictKind: "edit", conflictAt: at },
        { author: "Alex", timeZone },
      ),
    ).toBe("Conflit · Alex, 18/12 à 19:42");
    expect(
      conflictLabel(
        { conflictKind: "delete", conflictAt: at },
        { author: "Alex", timeZone },
      ),
    ).toBe("Conflit · suppression par Alex, 18/12 à 19:42");
  });

  it("leaves the name out when it is not known", () => {
    expect(
      conflictLabel({ conflictKind: "edit", conflictAt: at }, { timeZone }),
    ).toBe("Conflit · 18/12 à 19:42");
    expect(
      conflictLabel({ conflictKind: "delete", conflictAt: at }, { timeZone }),
    ).toBe("Conflit · suppression, 18/12 à 19:42");
  });
});

describe("deleting a dish planned in coming meals", () => {
  const entry = (id: string) => ({ dish: { id } }) as DayMeals["lunch"][number];
  const noItems = { items: { lunch: [], dinner: [] } };
  const days: DayMeals[] = [
    {
      date: "2026-12-20",
      lunch: [entry("gratin")],
      dinner: [entry("soupe")],
      ...noItems,
    },
    { date: "2026-12-21", lunch: [], dinner: [], ...noItems },
    {
      date: "2026-12-23",
      lunch: [entry("soupe")],
      dinner: [entry("quiche"), entry("gratin")],
      ...noItems,
    },
  ];

  it("finds the meals of the dish, in order", () => {
    expect(mealsWithDish(days, "gratin")).toEqual([
      { date: "2026-12-20", slot: "lunch" },
      { date: "2026-12-23", slot: "dinner" },
    ]);
    expect(mealsWithDish(days, "tajine")).toEqual([]);
  });

  it("names the only meal concerned", () => {
    expect(deletionConsequence([{ date: "2026-12-20", slot: "lunch" }])).toBe(
      "Ce plat est prévu au déjeuner de dimanche 20 : il sera retiré de ce repas. Les repas déjà passés gardent sa trace dans l’historique.",
    );
  });

  it("names every meal concerned", () => {
    expect(deletionConsequence(mealsWithDish(days, "soupe"))).toBe(
      "Ce plat est prévu au dîner de dimanche 20 et au déjeuner de mercredi 23 : il sera retiré de ces repas. Les repas déjà passés gardent sa trace dans l’historique.",
    );
  });

  it("says so when no coming meal plans the dish", () => {
    expect(deletionConsequence([])).toBe(
      "Ce plat n’est prévu dans aucun repas à venir. Les repas déjà passés gardent sa trace dans l’historique.",
    );
  });
});
