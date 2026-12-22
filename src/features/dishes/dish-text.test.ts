import { describe, expect, it } from "vitest";

import {
  capitalize,
  categoryCountLabel,
  conflictLabel,
  deletionConsequence,
  dishCountLabel,
  ingredientCountLabel,
  mealDayLabel,
  noDishTitle,
  noFilteredDishText,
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

describe("the title of an empty filtered list", () => {
  const quick = { label: "Rapide" };
  const cold = { label: "Froid" };
  const baked = { label: "Au four" };

  it("names the course alone, or nothing", () => {
    expect(noDishTitle("", [], null)).toBe("Aucun plat");
    expect(noDishTitle("", [], "dessert")).toBe(
      "Aucun plat parmi les desserts",
    );
  });

  it("names one, two or three categories, all required (ticket #154)", () => {
    expect(noDishTitle("", [quick], null)).toBe(
      "Aucun plat dans «\u00a0Rapide\u00a0»",
    );
    expect(noDishTitle("", [quick, cold], null)).toBe(
      "Aucun plat dans «\u00a0Rapide\u00a0» et «\u00a0Froid\u00a0»",
    );
    expect(noDishTitle("", [quick, cold, baked], null)).toBe(
      "Aucun plat dans «\u00a0Rapide\u00a0», «\u00a0Froid\u00a0» et «\u00a0Au four\u00a0»",
    );
  });

  it("names the categories after the course and the search", () => {
    expect(noDishTitle("", [quick], "dessert")).toBe(
      "Aucun plat parmi les desserts de «\u00a0Rapide\u00a0»",
    );
    expect(noDishTitle("", [quick, cold], "dessert")).toBe(
      "Aucun plat parmi les desserts de «\u00a0Rapide\u00a0» et «\u00a0Froid\u00a0»",
    );
    expect(noDishTitle("", [quick, cold, baked], "starter")).toBe(
      "Aucun plat parmi les entrées de «\u00a0Rapide\u00a0», «\u00a0Froid\u00a0» et «\u00a0Au four\u00a0»",
    );
    expect(noDishTitle("gratin", [quick, cold], null)).toBe(
      "Aucun plat nommé «\u00a0gratin\u00a0» dans «\u00a0Rapide\u00a0» et «\u00a0Froid\u00a0»",
    );
  });

  it("says where such dishes will show", () => {
    expect(noFilteredDishText(0, true)).toBe(
      "Les plats de ce type s’afficheront ici.",
    );
    expect(noFilteredDishText(1, false)).toBe(
      "Les plats rangés dans cette catégorie s’afficheront ici.",
    );
    expect(noFilteredDishText(2, true)).toBe(
      "Les plats de ce type rangés dans toutes ces catégories s’afficheront ici.",
    );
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
  it("names the only meal concerned", () => {
    expect(deletionConsequence([{ date: "2026-12-20", slot: "lunch" }])).toBe(
      "Ce plat est prévu au déjeuner de dimanche 20 : il sera retiré de ce repas. Les repas déjà passés gardent sa trace dans l’historique.",
    );
  });

  it("names every meal concerned", () => {
    expect(
      deletionConsequence([
        { date: "2026-12-20", slot: "dinner" },
        { date: "2026-12-23", slot: "lunch" },
      ]),
    ).toBe(
      "Ce plat est prévu au dîner de dimanche 20 et au déjeuner de mercredi 23 : il sera retiré de ces repas. Les repas déjà passés gardent sa trace dans l’historique.",
    );
  });

  it("says so when no coming meal plans the dish", () => {
    expect(deletionConsequence([])).toBe(
      "Ce plat n’est prévu dans aucun repas à venir. Les repas déjà passés gardent sa trace dans l’historique.",
    );
  });
});

describe("day of a meal in the table", () => {
  it("gives the day and the month, and the year once it is far", () => {
    expect(mealDayLabel("2026-12-12", "2026-12-21")).toBe("12 déc.");
    expect(mealDayLabel("2027-01-02", "2026-12-21")).toBe("2 janv.");
    expect(mealDayLabel("2026-07-01", "2026-12-21")).toBe("1 juil.");
    expect(mealDayLabel("2025-12-12", "2026-12-21")).toBe("12 déc. 2025");
    expect(mealDayLabel("2023-05-14", "2026-12-21")).toBe("14 mai 2023");
  });
});
