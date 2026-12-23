import { validate, version } from "uuid";
import { describe, expect, it } from "vitest";

import {
  conflictCopyId,
  deterministicId,
  dishCategoryId,
  initialCategoryId,
  mealDishId,
  newId,
  plannedShoppingItemId,
  mealRemarkId,
  regularItemId,
} from "./ids";
import { normalizeLabel } from "./labels";
import { newRowDefaults, ROW_SCHEMAS } from "./schema";

const DISH_A = "0b0e7a52-6a2f-4a8e-9a55-1f2f3c4d5e6f";
const DISH_B = "7c9d2e10-3b4a-4f6e-8d7c-9a8b7c6d5e4f";

describe("random identifiers", () => {
  it("creates a new valid UUID each time", () => {
    const first = newId();
    const second = newId();
    expect(validate(first)).toBe(true);
    expect(version(first)).toBe(4);
    expect(second).not.toBe(first);
  });
});

describe("deterministic identifiers", () => {
  it("is a stable UUID v5: the same key always gives the same identifier", () => {
    const id = mealDishId("2026-12-21", "dinner", DISH_A);
    expect(validate(id)).toBe(true);
    expect(version(id)).toBe(5);
    expect(mealDishId("2026-12-21", "dinner", DISH_A)).toBe(id);
  });

  it("never changes over time: pinned value", () => {
    // Changing the namespace or the key format would orphan every stored row.
    expect(mealDishId("2026-12-21", "dinner", DISH_A)).toBe(
      deterministicId("meal-dish", "2026-12-21", "dinner", DISH_A),
    );
    expect(initialCategoryId("rapide")).toBe(
      "d55b12ae-9fa2-5eaf-a8ce-46d00bd05c8d",
    );
  });

  it("gives the same dish in the same meal one identifier, whoever plans it", () => {
    const onPhone = mealDishId("2026-12-21", "dinner", DISH_A);
    const onLaptop = mealDishId("2026-12-21", "dinner", DISH_A);
    expect(onLaptop).toBe(onPhone);
  });

  it("separates dates, slots and dishes", () => {
    const ids = new Set([
      mealDishId("2026-12-21", "dinner", DISH_A),
      mealDishId("2026-12-21", "lunch", DISH_A),
      mealDishId("2026-12-22", "dinner", DISH_A),
      mealDishId("2026-12-21", "dinner", DISH_B),
    ]);
    expect(ids.size).toBe(4);
  });

  it("does not mix kinds built from the same parts", () => {
    expect(dishCategoryId(DISH_A, DISH_B)).not.toBe(
      plannedShoppingItemId(DISH_A, DISH_B),
    );
    expect(dishCategoryId(DISH_A, DISH_B)).not.toBe(
      dishCategoryId(DISH_B, DISH_A),
    );
  });

  it("derives one conflict copy per mutation", () => {
    expect(conflictCopyId(DISH_A)).toBe(conflictCopyId(DISH_A));
    expect(conflictCopyId(DISH_A)).not.toBe(conflictCopyId(DISH_B));
    expect(conflictCopyId(DISH_A)).not.toBe(DISH_A);
  });
});

describe("regularItemId (ticket #164)", () => {
  it("is the same for one name on every device, accents counted", () => {
    const id = (label: string) => regularItemId(normalizeLabel(label));
    expect(id(" LAIT ")).toBe(id("lait"));
    expect(id("Pâte")).not.toBe(id("Pâté"));
  });

  it("is not checked against the row, which keeps it once renamed", () => {
    const row = {
      ...newRowDefaults(),
      id: regularItemId("lait"),
      label: "Lait entier",
      storeId: null,
      position: 1,
      positionChosenAt: "2026-12-20T10:00:00.000Z",
    };
    expect(ROW_SCHEMAS.regularItems.parse(row)).toEqual(row);
  });
});

describe("mealRemarkId (ticket #179)", () => {
  it("is one per meal on every device, and another at each rank", () => {
    const id = mealRemarkId("2026-12-24", "dinner");
    expect(mealRemarkId("2026-12-24", "dinner", 0)).toBe(id);
    expect(
      new Set([
        id,
        mealRemarkId("2026-12-24", "lunch"),
        mealRemarkId("2026-12-25", "dinner"),
        mealRemarkId("2026-12-24", "dinner", 1),
        mealRemarkId("2026-12-24", "dinner", 2),
      ]).size,
    ).toBe(5);
  });

  it("is not checked against the row: a note in another meal is valid", () => {
    const row = {
      ...newRowDefaults(),
      id: mealRemarkId("2026-12-24", "dinner"),
      date: "2026-12-25",
      slot: "lunch",
      label: "6 personnes, invités",
    };
    expect(ROW_SCHEMAS.mealRemarks.parse(row)).toEqual(row);
  });
});
