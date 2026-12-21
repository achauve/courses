import { describe, expect, it } from "vitest";

import {
  bulkDeletionText,
  categoryAddedMessage,
  categoryRemovedMessage,
  categoryUseNote,
  courseSetMessage,
  deletionConfirmLabel,
  deletionTitle,
  dishesRemovedMessage,
  selectedCountLabel,
} from "./bulk-text";

describe("the wording of the bulk actions", () => {
  it("counts the selection", () => {
    expect(selectedCountLabel(1)).toBe("1 plat sélectionné");
    expect(selectedCountLabel(3)).toBe("3 plats sélectionnés");
  });

  it("says what was done", () => {
    expect(categoryAddedMessage("Rapide", 3)).toBe(
      "« Rapide » ajoutée à 3 plats.",
    );
    expect(categoryRemovedMessage("Froid", 1)).toBe(
      "« Froid » retirée de 1 plat.",
    );
    expect(courseSetMessage("dessert", 2)).toBe(
      "2 plats passés en « Dessert ».",
    );
    expect(courseSetMessage("starter", 1)).toBe("1 plat passé en « Entrée ».");
    expect(dishesRemovedMessage(1)).toBe("1 plat supprimé.");
    expect(dishesRemovedMessage(12)).toBe("12 plats supprimés.");
  });

  it("tells where a category already is, in its menu", () => {
    expect(categoryUseNote(3, 3, "add")).toBe("Déjà sur les 3");
    expect(categoryUseNote(1, 1, "add")).toBe("Déjà sur le plat");
    expect(categoryUseNote(1, 3, "add")).toBe("Déjà sur 1");
    expect(categoryUseNote(2, 3, "remove")).toBe("Sur 2");
    expect(categoryUseNote(3, 3, "remove")).toBe("Sur les 3");
  });
});

describe("the confirmation of a bulk deletion", () => {
  it("names the only dish, or counts them", () => {
    expect(deletionTitle(["Taboulé"])).toBe("Supprimer « Taboulé » ?");
    expect(deletionTitle(["Taboulé", "Ratatouille"])).toBe(
      "Supprimer 2 plats ?",
    );
    expect(deletionConfirmLabel(1)).toBe("Supprimer le plat");
    expect(deletionConfirmLabel(2)).toBe("Supprimer les 2 plats");
  });

  it("names up to three dishes, and says they are in no upcoming meal", () => {
    expect(
      bulkDeletionText(["Gratin dauphinois de mamie", "Tarte aux pommes"], []),
    ).toBe(
      "« Gratin dauphinois de mamie » et « Tarte aux pommes » ne sont prévus dans aucun repas à venir. Les repas déjà passés gardent leur nom dans l’historique.",
    );
    expect(
      bulkDeletionText(
        ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L"],
        [],
      ),
    ).toMatch(/^« A », « B », « C » et 9 autres ne sont prévus/);
    expect(bulkDeletionText(["A", "B", "C", "D"], [])).toMatch(
      /^« A », « B », « C » et 1 autre ne sont/,
    );
    expect(bulkDeletionText(["Taboulé"], [])).toMatch(
      /^« Taboulé » n’est prévu dans aucun repas à venir\./,
    );
  });

  it("says which upcoming meals they leave", () => {
    // Monday 21 and Tuesday 22 December 2026.
    expect(
      bulkDeletionText(
        ["Taboulé", "Ratatouille"],
        [
          { date: "2026-12-21", slot: "dinner" },
          { date: "2026-12-22", slot: "lunch" },
        ],
      ),
    ).toBe(
      "« Taboulé » et « Ratatouille » seront retirés des repas à venir où ils sont prévus : au dîner de lundi 21 et au déjeuner de mardi 22. Les repas déjà passés gardent leur nom dans l’historique.",
    );
    expect(
      bulkDeletionText(
        ["Taboulé"],
        ["21", "22", "23", "24", "25", "26"].map((day) => ({
          date: `2026-12-${day}`,
          slot: "lunch" as const,
        })),
      ),
    ).toBe(
      "« Taboulé » sera retiré des repas à venir où il est prévu : au déjeuner de lundi 21, au déjeuner de mardi 22, au déjeuner de mercredi 23, au déjeuner de jeudi 24 et 2 autres repas. Les repas déjà passés gardent leur nom dans l’historique.",
    );
  });
});
