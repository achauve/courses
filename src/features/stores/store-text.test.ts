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
      "Supprimer le magasin « Magasin bio » ?",
    );
    expect(deletionText(6)).toBe(
      "Ses 6 ingrédients passeront « Sans magasin », dans vos plats comme dans la liste de courses. Aucun plat ni ingrédient n’est supprimé.",
    );
    expect(deletionText(1)).toMatch(/^Son ingrédient passera « Sans magasin »/);
    expect(deletionText(0)).toMatch(/^Aucun ingrédient ne le porte\./);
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
