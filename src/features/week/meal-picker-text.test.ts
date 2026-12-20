import { describe, expect, it } from "vitest";

import type { NoteUse } from "@/lib/local-db/hooks";

import {
  addButtonLabel,
  creationSubtitle,
  lastTimeLabel,
  matchingNotes,
  noteUseLabel,
  pickerSubtitle,
  pickerTitle,
} from "./meal-picker-text";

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

  it("counts the dishes and free texts to add", () => {
    expect(addButtonLabel(0)).toBe("Choisissez un plat");
    expect(addButtonLabel(1)).toBe("Ajouter 1 plat");
    expect(addButtonLabel(2)).toBe("Ajouter 2 plats");
    expect(addButtonLabel(0, 1)).toBe("Ajouter 1 texte libre");
    expect(addButtonLabel(1, 1)).toBe("Ajouter 1 plat et 1 texte libre");
    expect(addButtonLabel(2, 2)).toBe("Ajouter 2 plats et 2 textes libres");
  });
});

describe("free texts already written", () => {
  const uses: NoteUse[] = [
    { label: "Restaurant", lastDate: "2026-12-16", nextDate: null },
    { label: "Restes", lastDate: "2026-12-12", nextDate: null },
    { label: "Chez les parents", lastDate: null, nextDate: "2026-12-26" },
  ];

  it("come back only when they contain what was typed", () => {
    const labels = (query: string) =>
      matchingNotes(uses, query).map((use) => use.label);

    expect(labels("restau")).toEqual(["Restaurant"]);
    expect(labels("RES")).toEqual(["Restaurant", "Restes"]);
    expect(labels(" parents ")).toEqual(["Chez les parents"]);
    expect(labels("")).toEqual([]);
    expect(labels("tajine")).toEqual([]);
  });

  it("say when they were last written", () => {
    expect(noteUseLabel(uses[0])).toBe(
      "Déjà noté, sans plat · dernière fois mer. 16 déc.",
    );
    expect(noteUseLabel(uses[2])).toBe(
      "Déjà noté, sans plat · prévu sam. 26 déc.",
    );
  });
});
