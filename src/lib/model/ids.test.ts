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
} from "./ids";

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
