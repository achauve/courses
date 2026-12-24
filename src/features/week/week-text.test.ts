import { describe, expect, it } from "vitest";

import type { MealItem } from "@/lib/local-db/hooks";

import {
  addDishLabel,
  dayCase,
  type DayCase,
  dayDate,
  dayName,
  dayPlanLabel,
  isMonday,
  keptMealsLabel,
  mealTitle,
  movedMessage,
  oneLine,
  periodLabel,
  planEndLabel,
  planLengthButtonLabel,
  planLengthLabel,
  plannedMealsLabel,
  relativeDayLabel,
  remainingLabel,
  remarkChangedHint,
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

  it("names the length of the period and what a shorter one leaves out of sight (ticket #127)", () => {
    expect(planLengthLabel(14)).toBe("14 jours");
    expect(planLengthButtonLabel(7)).toBe("Durée de la période : 7 jours");
    expect(planEndLabel("2026-12-22", 14)).toBe("jusqu’au lun. 4 janvier");
    expect(keptMealsLabel(3, "2026-12-22", 7)).toBe(
      "3 repas prévus après le lun. 28 décembre restent enregistrés.",
    );
    expect(keptMealsLabel(1, "2026-12-22", 10)).toBe(
      "1 repas prévu après le jeu. 31 décembre reste enregistré.",
    );
    expect(isMonday("2026-12-28")).toBe(true);
    expect(isMonday("2026-12-27")).toBe(false);
  });
});

describe("the note of a meal (ticket #179)", () => {
  it("says how many characters are left, for the last 20", () => {
    expect(remainingLabel(21)).toBeNull();
    expect(remainingLabel(20)).toBe("20 caractères restants");
    expect(remainingLabel(1)).toBe("1 caractère restant");
    expect(remainingLabel(0)).toBe("0 caractère restant");
  });

  it("puts a pasted text on one line", () => {
    expect(oneLine("6 personnes, \r\n\n  invités")).toBe(
      "6 personnes, invités",
    );
    // The space being typed at the end stays.
    expect(oneLine("6 personnes ")).toBe("6 personnes ");
  });

  it("says what another device did to it, and what saving will do", () => {
    expect(remarkChangedHint("6", "6")).toBeNull();
    expect(remarkChangedHint(null, null)).toBeNull();
    expect(remarkChangedHint("6", null)).toBe(
      "Cette note vient d’être retirée. Enregistrer la remettra.",
    );
    expect(remarkChangedHint(null, "8")).toBe(
      "Ce repas vient de recevoir une note : «\u00a08\u00a0». Enregistrer la remplacera.",
    );
  });
});

describe("moving a meal", () => {
  const thursday = { date: "2026-12-24", slot: "dinner" } as const;
  const friday = { date: "2026-12-25", slot: "dinner" } as const;

  it.each([
    [false, false, false, "Repas déplacé au dîner de vendredi."],
    [false, true, false, "Note déplacée au dîner de vendredi."],
    [true, false, false, "Dîner de jeudi échangé avec le dîner de vendredi."],
    [
      true,
      false,
      true,
      "Dîner de jeudi 24 échangé avec le dîner de vendredi 25.",
    ],
  ])(
    "says what it did: swapped %s, a note alone %s, a long period %s",
    (swapped, noteOnly, longPeriod, message) => {
      const move = { from: thursday, to: friday, swapped };
      expect(movedMessage(move, noteOnly, longPeriod)).toBe(message);
    },
  );
});
