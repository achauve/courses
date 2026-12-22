import { describe, expect, it } from "vitest";

import { LABEL_MAX_LENGTH } from "@/lib/model/schema";

import {
  commitDraft,
  draftStoreId,
  initialDishFormValues,
  isDirty,
  moveLine,
  removeLine,
  toDishInput,
  toggleCategory,
  updateLine,
  validateDishForm,
  type DishFormValues,
} from "./dish-form-state";

function form(overrides: Partial<DishFormValues> = {}): DishFormValues {
  return {
    name: "Gratin",
    course: "main",
    recipeUrl: "",
    savedRecipeUrl: null,
    storeId: null,
    savedStoreId: null,
    categoryIds: [],
    lines: [
      { key: "a", id: "ingredient-a", label: "Pommes de terre", storeId: "s1" },
      { key: "b", id: "ingredient-b", label: "Crème", storeId: "s2" },
      { key: "c", label: "Ail", storeId: null },
    ],
    draftLabel: "",
    ...overrides,
  };
}

const labels = (values: DishFormValues) =>
  values.lines.map((line) => line.label);

describe("initialDishFormValues", () => {
  it("starts a new dish empty, or with the name searched for", () => {
    expect(initialDishFormValues(null)).toEqual({
      name: "",
      course: "main",
      recipeUrl: "",
      savedRecipeUrl: null,
      storeId: null,
      savedStoreId: null,
      categoryIds: [],
      lines: [],
      draftLabel: "",
    });
    expect(initialDishFormValues(null, "Tajine").name).toBe("Tajine");
  });
});

describe("the line that adds an ingredient", () => {
  it("takes the store of the last line", () => {
    expect(draftStoreId(form())).toBeNull();
    expect(draftStoreId(form({ lines: form().lines.slice(0, 2) }))).toBe("s2");
    expect(draftStoreId(form({ lines: [] }))).toBeNull();
  });

  it("keeps the store chosen for it, even no store", () => {
    const lines = form().lines.slice(0, 2);
    expect(draftStoreId(form({ lines, draftStoreId: "s1" }))).toBe("s1");
    expect(draftStoreId(form({ lines, draftStoreId: null }))).toBeNull();
  });

  it("becomes a line with its store, and the next one follows it", () => {
    const added = commitDraft(
      form({ draftLabel: "  Muscade ", draftStoreId: "s1" }),
    );

    expect(labels(added)).toEqual([
      "Pommes de terre",
      "Crème",
      "Ail",
      "Muscade",
    ]);
    expect(added.lines.at(-1)).toMatchObject({ storeId: "s1" });
    expect(added.lines.at(-1)).not.toHaveProperty("id");
    expect(added.draftLabel).toBe("");
    expect(draftStoreId(added)).toBe("s1");
  });

  it("adds nothing when it is blank", () => {
    const values = form({ draftLabel: "   " });
    expect(commitDraft(values)).toBe(values);
  });
});

describe("editing lines", () => {
  it("changes the label or the store of one line only", () => {
    const changed = updateLine(form(), "b", { storeId: null });
    expect(changed.lines.map((line) => line.storeId)).toEqual([
      "s1",
      null,
      null,
    ]);
    expect(labels(updateLine(form(), "c", { label: "Ail rose" }))).toEqual([
      "Pommes de terre",
      "Crème",
      "Ail rose",
    ]);
  });

  it("removes a line", () => {
    expect(labels(removeLine(form(), "a"))).toEqual(["Crème", "Ail"]);
  });

  it("moves a line with its store", () => {
    const moved = moveLine(form(), 0, 2);
    expect(labels(moved)).toEqual(["Crème", "Ail", "Pommes de terre"]);
    expect(moved.lines[2]).toMatchObject({ id: "ingredient-a", storeId: "s1" });
    expect(labels(moveLine(form(), 2, 1))).toEqual([
      "Pommes de terre",
      "Ail",
      "Crème",
    ]);
  });

  it("ignores a move out of the list", () => {
    const values = form();
    expect(moveLine(values, 0, -1)).toBe(values);
    expect(moveLine(values, 2, 3)).toBe(values);
    expect(moveLine(values, 1, 1)).toBe(values);
  });

  it("toggles a category", () => {
    const once = toggleCategory(form(), "c1");
    expect(once.categoryIds).toEqual(["c1"]);
    expect(toggleCategory(once, "c1").categoryIds).toEqual([]);
  });
});

describe("toDishInput", () => {
  it("keeps identifiers and order, trims labels and drops blank lines", () => {
    const values = updateLine(
      updateLine(form({ name: "  Gratin dauphinois " }), "b", { label: "  " }),
      "c",
      { label: " Ail rose " },
    );

    expect(toDishInput(values, "dish-1")).toEqual({
      id: "dish-1",
      name: "Gratin dauphinois",
      course: "main",
      recipeUrl: null,
      categoryIds: [],
      ingredients: [
        { id: "ingredient-a", label: "Pommes de terre", defaultStoreId: "s1" },
        { label: "Ail rose", defaultStoreId: null },
      ],
    });
  });

  it("counts a text left in the adding line as an ingredient", () => {
    const input = toDishInput(form({ lines: [], draftLabel: "Sel" }));
    expect(input).not.toHaveProperty("id");
    expect(input.ingredients).toEqual([{ label: "Sel", defaultStoreId: null }]);
  });
});

describe("the course", () => {
  it("is a main for a new dish, and is saved as chosen", () => {
    expect(initialDishFormValues(null).course).toBe("main");
    const values = form({ course: "dessert" });
    expect(toDishInput(values).course).toBe("dessert");
    expect(isDirty(values, form())).toBe(true);
  });
});

describe("the link of the recipe", () => {
  const saved = "https://recettes.example.test/gratin";

  it("keeps the link of the dish as it was when left alone", () => {
    // Even written otherwise than the form would write it.
    const odd = "HTTPS://Recettes.example.test/gratin";
    const values = form({ recipeUrl: odd, savedRecipeUrl: odd });
    expect(toDishInput(values).recipeUrl).toBe(odd);
    expect(validateDishForm(values)).toEqual({});
    expect(isDirty(values, values)).toBe(false);
  });

  it("writes a new address as parsed, completed with https", () => {
    const values = form({ recipeUrl: " www.example.test/tajine " });
    expect(validateDishForm(values)).toEqual({});
    expect(toDishInput(values).recipeUrl).toBe(
      "https://www.example.test/tajine",
    );
    expect(isDirty(values, form())).toBe(true);
  });

  it("removes the link when the field is emptied", () => {
    const values = form({ recipeUrl: "  ", savedRecipeUrl: saved });
    expect(validateDishForm(values)).toEqual({});
    expect(toDishInput(values).recipeUrl).toBeNull();
  });

  it("refuses another scheme, a word and a too long address", () => {
    expect(
      validateDishForm(form({ recipeUrl: "javascript:alert(1)" })).recipeUrl,
    ).toBe("Seules les adresses web en http:// ou https:// sont acceptées.");
    expect(
      validateDishForm(form({ recipeUrl: "data:text/html,x" })).recipeUrl,
    ).toBe("Seules les adresses web en http:// ou https:// sont acceptées.");
    expect(validateDishForm(form({ recipeUrl: "gratin" })).recipeUrl).toBe(
      "Cette adresse n’est pas valide : collez l’adresse de la page de la recette.",
    );
    expect(
      validateDishForm(
        form({ recipeUrl: `https://example.test/${"a".repeat(2048)}` }),
      ).recipeUrl,
    ).toBe(
      // A narrow no-break space between the thousands, as French writes it.
      "Cette adresse est trop longue (2\u202f048 caractères au plus).",
    );
  });

  it("reports the name and the link together", () => {
    expect(
      Object.keys(
        validateDishForm(form({ name: "", recipeUrl: "ftp://x.test" })),
      ),
    ).toEqual(["name", "recipeUrl"]);
  });
});

describe("isDirty", () => {
  it("is false for an untouched form, whatever the blanks", () => {
    const initial = form();
    expect(isDirty(initial, initial)).toBe(false);
    expect(isDirty({ ...initial, name: "Gratin " }, initial)).toBe(false);
    expect(isDirty({ ...initial, draftLabel: "  " }, initial)).toBe(false);
    expect(isDirty({ ...initial, draftStoreId: "s1" }, initial)).toBe(false);
  });

  it("is true once something that would be saved has changed", () => {
    const initial = form();
    expect(isDirty({ ...initial, name: "Gratin de mamie" }, initial)).toBe(
      true,
    );
    expect(isDirty(toggleCategory(initial, "c1"), initial)).toBe(true);
    expect(isDirty(removeLine(initial, "a"), initial)).toBe(true);
    expect(isDirty(moveLine(initial, 0, 1), initial)).toBe(true);
    expect(isDirty(updateLine(initial, "a", { storeId: null }), initial)).toBe(
      true,
    );
    expect(isDirty({ ...initial, draftLabel: "Sel" }, initial)).toBe(true);
  });

  it("ignores the order in which categories were chosen", () => {
    const initial = form({ categoryIds: ["c1", "c2"] });
    expect(isDirty({ ...initial, categoryIds: ["c2", "c1"] }, initial)).toBe(
      false,
    );
  });
});

describe("validateDishForm", () => {
  it("requires a name", () => {
    expect(validateDishForm(form({ name: "  " }))).toEqual({
      name: "Donnez un nom au plat.",
    });
    expect(validateDishForm(form())).toEqual({});
  });

  it("refuses a name longer than the model allows", () => {
    const name = "a".repeat(LABEL_MAX_LENGTH + 1);
    expect(validateDishForm(form({ name })).name).toContain(
      String(LABEL_MAX_LENGTH),
    );
  });
});
