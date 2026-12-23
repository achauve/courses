import { describe, expect, it } from "vitest";

import type { Store } from "@/lib/model/schema";

import {
  deletionText,
  deletionTitle,
  ingredientCountLabel,
  NAME_MISSING,
  NAME_TAKEN,
  positionLabel,
  storeLabelError,
} from "./store-text";

const stores = [
  { id: "a", label: "Marché" },
  { id: "b", label: "Magasin bio" },
] as Store[];

describe("store wording", () => {
  it("counts the ingredients that carry a store", () => {
    expect(ingredientCountLabel(0)).toBe("Aucun ingrédient");
    expect(ingredientCountLabel(1)).toBe("1 ingrédient");
    expect(ingredientCountLabel(20)).toBe("20 ingrédients");
  });

  it("says what a deletion moves, and that nothing else is deleted", () => {
    expect(deletionTitle("Magasin bio")).toBe(
      "Supprimer le magasin «\u00a0Magasin bio\u00a0» ?",
    );
    expect(deletionText(6)).toBe(
      "Ses 6 ingrédients passeront «\u00a0Sans magasin\u00a0», dans vos plats comme dans la liste de courses. Aucun plat ni ingrédient n’est supprimé.",
    );
    expect(deletionText(1)).toMatch(
      /^Son ingrédient passera «\u00a0Sans magasin\u00a0»/,
    );
    expect(deletionText(0)).toMatch(/^Aucun ingrédient ne le porte\./);
  });

  it("says where the dishes without ingredient of a deleted store go (ticket #124)", () => {
    expect(deletionText(3, 2, "Supermarché")).toBe(
      "Ses 3 ingrédients passeront «\u00a0Sans magasin\u00a0», dans vos plats comme dans la liste de courses. Ses 2 plats sans ingrédient iront dans le magasin par défaut, «\u00a0Supermarché\u00a0». Aucun plat ni ingrédient n’est supprimé.",
    );
    expect(deletionText(3, 1, null)).toContain(
      " Son plat sans ingrédient ira «\u00a0Sans magasin\u00a0». ",
    );
    expect(deletionText(0, 1, "Marché")).toBe(
      "Aucun ingrédient ne le porte. Les articles de la liste de courses rangés dans ce magasin passeront «\u00a0Sans magasin\u00a0». Son plat sans ingrédient ira dans le magasin par défaut, «\u00a0Marché\u00a0». Aucun plat ni ingrédient n’est supprimé.",
    );
    // No such dish: the sentence is not there.
    expect(deletionText(3, 0, "Marché")).not.toContain("plat sans ingrédient");
  });

  it("says what the regular items of a deleted store become (ticket #164)", () => {
    expect(deletionText(6, 0, null, 3)).toBe(
      "Ses 6 ingrédients et ses 3 articles réguliers passeront «\u00a0Sans magasin\u00a0», dans vos plats comme dans la liste de courses. Aucun plat, ingrédient ni article régulier n’est supprimé.",
    );
    expect(deletionText(1, 0, null, 1)).toMatch(
      /^Son ingrédient et son article régulier passeront /,
    );
    expect(deletionText(0, 0, null, 1)).toBe(
      "Aucun ingrédient ne le porte. Les articles de la liste de courses rangés dans ce magasin et son article régulier passeront «\u00a0Sans magasin\u00a0». Aucun plat, ingrédient ni article régulier n’est supprimé.",
    );
  });

  it("refuses an empty name or the name of another store", () => {
    expect(storeLabelError("  ", stores)).toBe(NAME_MISSING);
    expect(storeLabelError(" marché ", stores)).toBe(NAME_TAKEN);
    expect(storeLabelError("Marché", stores, "a")).toBeNull();
    expect(storeLabelError("Fromager", stores)).toBeNull();
  });

  it("reads a position from one", () => {
    expect(positionLabel("Boucherie", 1, 4)).toBe(
      "Boucherie, position 2 sur 4",
    );
  });
});
