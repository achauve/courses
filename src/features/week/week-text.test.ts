import { describe, expect, it } from "vitest";

import type { MealItem } from "@/lib/local-db/hooks";

import {
  addDishLabel,
  dayCase,
  type DayCase,
  dayDate,
  dayName,
  dayPlanLabel,
  mealTitle,
  periodLabel,
  plannedMealsLabel,
  relativeDayLabel,
  removedMessage,
  removeFromMealLabel,
  shortDayName,
} from "./week-text";
import { msUntilMidnight } from "./use-today";

const planned = [{ kind: "note" }] as MealItem[];

describe("the four cases of a day", () => {
  it.each([
    ["both", planned, planned, "déjeuner et dîner prévus"],
    ["lunch", planned, [], "déjeuner prévu"],
    ["dinner", [], planned, "dîner prévu"],
    ["none", [], [], "aucun repas prévu"],
  ] as [DayCase, MealItem[], MealItem[], string][])(
    "%s",
    (expected, lunch, dinner, label) => {
      expect(dayCase({ items: { lunch, dinner } })).toBe(expected);
      expect(dayPlanLabel({ items: { lunch, dinner } })).toBe(label);
    },
  );
});

describe("dates", () => {
  it("names a day whatever the time zone", () => {
    expect(dayName("2026-12-19")).toBe("Samedi");
    expect(shortDayName("2026-12-19")).toBe("sam.");
    expect(dayDate("2026-12-19")).toBe("19 décembre");
    expect(dayDate("2027-01-01")).toBe("1 janvier");
  });

  it("writes the period of the window", () => {
    expect(periodLabel("2026-12-19", "2026-12-25")).toBe(
      "Du sam. 19 au ven. 25 décembre",
    );
    expect(periodLabel("2026-12-28", "2027-01-03")).toBe(
      "Du lun. 28 décembre au dim. 3 janvier",
    );
  });

  it("calls today and tomorrow by their name", () => {
    expect(relativeDayLabel("2026-12-31", "2026-12-31")).toBe("Aujourd’hui");
    expect(relativeDayLabel("2027-01-01", "2026-12-31")).toBe("Demain");
    expect(relativeDayLabel("2027-01-02", "2026-12-31")).toBeNull();
  });

  it("waits until the next midnight of the device", () => {
    expect(msUntilMidnight(new Date(2026, 11, 20, 23, 59, 30))).toBe(30_000);
    expect(msUntilMidnight(new Date(2026, 11, 31, 0, 0, 0))).toBe(
      24 * 3600_000,
    );
  });
});

describe("words", () => {
  it("counts the planned meals", () => {
    expect(plannedMealsLabel(0)).toBe("Aucun repas prévu");
    expect(plannedMealsLabel(1)).toBe("1 repas prévu");
    expect(plannedMealsLabel(9)).toBe("9 repas prévus");
  });

  it("names a meal and what is done to it", () => {
    expect(addDishLabel("2026-12-19", "lunch")).toBe(
      "Ajouter un plat au déjeuner de samedi",
    );
    expect(mealTitle("2026-12-20", "dinner")).toBe(
      "Dîner de dimanche 20 décembre",
    );
    expect(removeFromMealLabel("lunch")).toBe("Retirer du déjeuner");
    expect(removedMessage("Gratin dauphinois", "2026-12-20", "lunch")).toBe(
      "Gratin dauphinois retiré du déjeuner de dimanche.",
    );
  });
});
