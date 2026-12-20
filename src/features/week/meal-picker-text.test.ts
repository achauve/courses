import { describe, expect, it } from "vitest";

import type { DayMeals, MealEntry } from "@/lib/local-db/queries";

import {
  addButtonLabel,
  creationSubtitle,
  lastMealDates,
  lastTimeLabel,
  pickerSubtitle,
  pickerTitle,
} from "./meal-picker-text";

const entry = (dishId: string) => ({ dish: { id: dishId } }) as MealEntry;
const day = (
  date: string,
  lunch: string[],
  dinner: string[] = [],
): DayMeals => ({
  date,
  lunch: lunch.map(entry),
  dinner: dinner.map(entry),
  items: { lunch: [], dinner: [] },
});

describe("lastMealDates", () => {
  it("keeps the last past meal of each dish", () => {
    const last = lastMealDates(
      [
        day("2026-12-10", ["gratin"], ["soupe"]),
        day("2026-12-17", [], ["gratin"]),
        day("2026-12-18", ["omelette"]),
        // Today and later are not « last time ».
        day("2026-12-19", ["soupe"]),
        day("2026-12-20", ["omelette"]),
      ],
      "2026-12-19",
    );
    expect(Object.fromEntries(last)).toEqual({
      gratin: "2026-12-17",
      soupe: "2026-12-10",
      omelette: "2026-12-18",
    });
  });
});

describe("words of the panel", () => {
  it("dates the last time", () => {
    expect(lastTimeLabel("2026-12-17")).toBe("Dernière fois : jeu. 17 déc.");
  });

  it("names the meal", () => {
    expect(pickerTitle("dinner")).toBe("Ajouter au dîner");
    expect(pickerSubtitle("2026-12-21")).toBe("Lundi 21 décembre");
    expect(creationSubtitle("2026-12-21", "dinner")).toBe(
      "Il sera ajouté au dîner de lundi 21 décembre.",
    );
  });

  it("counts the dishes to add", () => {
    expect(addButtonLabel(0)).toBe("Choisissez un plat");
    expect(addButtonLabel(1)).toBe("Ajouter 1 plat");
    expect(addButtonLabel(2)).toBe("Ajouter 2 plats");
  });
});
