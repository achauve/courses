import { describe, expect, it } from "vitest";

import {
  historyDayLabel,
  historyDayRest,
  notReusedMessage,
  reusedMessage,
  targetDayName,
  weekSubtitle,
  weekTitle,
} from "./history-text";

const TODAY = "2026-12-19";

describe("history texts", () => {
  it("name a week by its days, with the years only when needed", () => {
    const title = (monday: string, until: string) =>
      weekTitle({ monday, until }, TODAY);

    expect(title("2026-12-14", "2026-12-18")).toBe("Du 14 au 18 décembre");
    expect(title("2026-11-30", "2026-12-06")).toBe(
      "Du 30 novembre au 6 décembre",
    );
    expect(title("2025-12-29", "2026-01-04")).toBe(
      "Du 29 décembre 2025 au 4 janvier 2026",
    );
    expect(title("2025-03-03", "2025-03-09")).toBe("Du 3 au 9 mars 2025");
    expect(title("2026-12-14", "2026-12-14")).toBe("Lundi 14 décembre");
  });

  it("count the meals of a week, and say when it is this one", () => {
    expect(weekSubtitle({ current: false, mealCount: 9 })).toBe("9 repas");
    expect(weekSubtitle({ current: true, mealCount: 1 })).toBe(
      "Semaine en cours, jusqu’à hier · 1 repas",
    );
    // A week of notes alone (ticket #179).
    expect(weekSubtitle({ current: false, mealCount: 0 })).toBe("Aucun repas");
    expect(weekSubtitle({ current: true, mealCount: 0 })).toBe(
      "Semaine en cours, jusqu’à hier · aucun repas",
    );
  });

  it("name the days", () => {
    expect(historyDayLabel("2026-12-14")).toBe("lun. 14");
    expect(historyDayRest("2026-12-14", TODAY)).toBe("décembre");
    expect(historyDayRest("2025-12-14", TODAY)).toBe("décembre 2025");
    expect(targetDayName(TODAY, TODAY)).toBe("Aujourd’hui");
    expect(targetDayName("2026-12-20", TODAY)).toBe("Demain");
    expect(targetDayName("2026-12-21", TODAY)).toBe("Lundi 21");
  });

  it("say what was taken up again, and what was not", () => {
    expect(reusedMessage({ dishes: 2, notes: 0 }, "2026-12-21", "dinner")).toBe(
      "2 plats ajoutés au dîner de lundi 21.",
    );
    expect(reusedMessage({ dishes: 1, notes: 1 }, "2026-12-19", "lunch")).toBe(
      "1 plat et 1 texte libre ajoutés au déjeuner de samedi 19.",
    );
    expect(reusedMessage({ dishes: 0, notes: 2 }, "2026-12-21", "dinner")).toBe(
      "2 textes libres ajoutés au dîner de lundi 21.",
    );
    expect(reusedMessage({ dishes: 0, notes: 0 }, "2026-12-21", "dinner")).toBe(
      "Tout est déjà prévu au dîner de lundi 21.",
    );
    expect(notReusedMessage(["Tajine", "Couscous", "Paella"])).toBe(
      "Tajine, Couscous et Paella ne sont plus dans vos plats : ils ne seront pas repris.",
    );
  });
});
