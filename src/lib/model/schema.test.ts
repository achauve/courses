import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  dishCategoryId,
  mealDishId,
  newId,
  plannedShoppingItemId,
  shoppingDishId,
} from "./ids";
import {
  categorySchema,
  dishCategorySchema,
  dishSchema,
  dishIngredientSchema,
  isCategoryIcon,
  mealDishSchema,
  newRowDefaults,
  shoppingDishSchema,
  shoppingItemSchema,
  storeSchema,
  syncedMetaSchema,
  type ShoppingItem,
} from "./schema";

const NOW = "2026-12-19T18:42:00.000Z";

function issuePaths(result: {
  success: boolean;
  error?: { issues: { path: PropertyKey[] }[] };
}) {
  return result.success
    ? []
    : result.error!.issues.map((issue) => issue.path.join("."));
}

describe("labels", () => {
  it("trims labels and rejects empty or oversized ones", () => {
    const row = {
      ...newRowDefaults(),
      id: newId(),
      label: "  Rapide  ",
      color: "honey",
      icon: "zap",
    };
    expect(categorySchema.parse(row).label).toBe("Rapide");
    expect(categorySchema.safeParse({ ...row, label: "   " }).success).toBe(
      false,
    );
    expect(
      categorySchema.safeParse({ ...row, label: "x".repeat(121) }).success,
    ).toBe(false);
  });

  it("rejects identifiers that are not UUIDs", () => {
    const row = {
      ...newRowDefaults(),
      id: "42",
      label: "Rapide",
      color: "honey",
      icon: null,
    };
    expect(issuePaths(categorySchema.safeParse(row))).toEqual(["id"]);
  });
});

describe("category", () => {
  const row = {
    ...newRowDefaults(),
    id: newId(),
    label: "Végé",
    color: "sage",
    icon: "leaf",
  };

  it("has one of the six hues and, if any, one of the pictograms", () => {
    expect(categorySchema.safeParse(row).success).toBe(true);
    expect(categorySchema.safeParse({ ...row, icon: null }).success).toBe(true);
  });

  it("rejects a missing or unknown hue", () => {
    const withoutColor: Partial<typeof row> = { ...row };
    delete withoutColor.color;
    expect(issuePaths(categorySchema.safeParse(withoutColor))).toEqual([
      "color",
    ]);
    expect(
      issuePaths(categorySchema.safeParse({ ...row, color: "red" })),
    ).toEqual(["color"]);
  });

  it("holds a pictogram only a later version knows as it is, but not an empty one", () => {
    const later = { ...row, icon: "eggplant" };
    expect(categorySchema.parse(later)).toEqual(later);
    expect(isCategoryIcon("eggplant")).toBe(false);
    expect(isCategoryIcon("carrot")).toBe(true);
    expect(isCategoryIcon(null)).toBe(false);
    expect(issuePaths(categorySchema.safeParse({ ...row, icon: "" }))).toEqual([
      "icon",
    ]);
  });
});

describe("sync columns", () => {
  it("accepts a row that has never been synchronised", () => {
    const row = {
      ...newRowDefaults(),
      id: newId(),
      label: "Marché",
      position: 1.5,
    };
    expect(storeSchema.safeParse(row).success).toBe(true);
    expect(syncedMetaSchema.safeParse(row).success).toBe(false);
  });

  it("accepts a synchronised row", () => {
    const row = {
      ...newRowDefaults(),
      id: newId(),
      label: "Marché",
      position: 2,
      createdAt: NOW,
      updatedAt: NOW,
      serverVersion: 12,
    };
    expect(storeSchema.safeParse(row).success).toBe(true);
    expect(syncedMetaSchema.safeParse(row).success).toBe(true);
  });

  it("rejects timestamps without an offset", () => {
    const row = {
      ...newRowDefaults(),
      id: newId(),
      label: "Marché",
      position: 1,
    };
    const result = storeSchema.safeParse({
      ...row,
      deletedAt: "2026-12-19 18:42",
    });
    expect(issuePaths(result)).toEqual(["deletedAt"]);
  });
});

describe("conflict marker", () => {
  const base = {
    ...newRowDefaults(),
    id: newId(),
    label: "Express",
    color: "sage",
    icon: null,
  };
  const author = newId();

  it("accepts a conflict copy pointing to its original", () => {
    const copy = {
      ...base,
      conflictOf: newId(),
      conflictKind: "edit",
      conflictBy: author,
      conflictAt: NOW,
    };
    expect(categorySchema.safeParse(copy).success).toBe(true);
  });

  it("accepts a row kept despite a concurrent deletion", () => {
    const kept = {
      ...base,
      conflictKind: "delete",
      conflictBy: author,
      conflictAt: NOW,
    };
    expect(categorySchema.safeParse(kept).success).toBe(true);
  });

  it("rejects incomplete or contradictory markers", () => {
    expect(
      issuePaths(categorySchema.safeParse({ ...base, conflictBy: author })),
    ).toEqual(["conflictBy"]);
    expect(
      issuePaths(
        categorySchema.safeParse({
          ...base,
          conflictKind: "edit",
          conflictBy: author,
        }),
      ),
    ).toEqual(["conflictAt", "conflictOf"]);
    expect(
      issuePaths(
        categorySchema.safeParse({
          ...base,
          conflictOf: newId(),
          conflictKind: "delete",
          conflictBy: author,
          conflictAt: NOW,
        }),
      ),
    ).toEqual(["conflictOf"]);
  });
});

describe("dish", () => {
  const dish = {
    ...newRowDefaults(),
    id: newId(),
    name: "Tajine",
    recipeUrl: null,
    course: "main",
    defaultStoreId: null,
    mergedInto: null,
  };

  it("may name the dish that replaces it, or none (ticket #275)", () => {
    expect(dishSchema.safeParse({ ...dish, mergedInto: newId() }).success).toBe(
      true,
    );
    for (const mergedInto of ["Gratin", "", undefined]) {
      expect(issuePaths(dishSchema.safeParse({ ...dish, mergedInto }))).toEqual(
        ["mergedInto"],
      );
    }
  });

  it("may have a store of its own, an identifier, or none (ticket #124)", () => {
    expect(
      dishSchema.safeParse({ ...dish, defaultStoreId: newId() }).success,
    ).toBe(true);
    for (const defaultStoreId of ["Marché", "", undefined]) {
      expect(
        issuePaths(dishSchema.safeParse({ ...dish, defaultStoreId })),
      ).toEqual(["defaultStoreId"]);
    }
  });

  it("is a starter, a main or a dessert, and nothing else", () => {
    for (const course of ["starter", "main", "dessert"]) {
      expect(dishSchema.safeParse({ ...dish, course }).success).toBe(true);
    }
    for (const course of ["plat", "Main", "", null, undefined]) {
      expect(issuePaths(dishSchema.safeParse({ ...dish, course }))).toEqual([
        "course",
      ]);
    }
  });

  it("may carry an http or https link to its recipe, or none", () => {
    expect(dishSchema.safeParse(dish).success).toBe(true);
    expect(
      dishSchema.safeParse({
        ...dish,
        recipeUrl: "https://recettes.example.test/tajine",
      }).success,
    ).toBe(true);
  });

  it("refuses a link of another scheme", () => {
    for (const recipeUrl of [
      "javascript:alert(1)",
      "data:,x",
      "file:///x",
      "",
    ]) {
      expect(issuePaths(dishSchema.safeParse({ ...dish, recipeUrl }))).toEqual([
        "recipeUrl",
      ]);
    }
  });

  it("drops a column it does not know instead of refusing the row", () => {
    // What the previous version did with the link, and what this one will
    // do with a column added after it.
    const parsed = dishSchema.parse({
      ...dish,
      photo: "https://example.test/p",
    });
    expect(parsed).toEqual(dish);
  });
});

describe("dish ingredient", () => {
  it("has an optional default store", () => {
    const row = {
      ...newRowDefaults(),
      id: newId(),
      dishId: newId(),
      label: "Tomates",
      position: 1,
      defaultStoreId: null,
    };
    expect(dishIngredientSchema.safeParse(row).success).toBe(true);
    expect(
      dishIngredientSchema.safeParse({ ...row, defaultStoreId: newId() })
        .success,
    ).toBe(true);
    expect(
      issuePaths(
        dishIngredientSchema.safeParse({ ...row, position: Infinity }),
      ),
    ).toEqual(["position"]);
  });
});

describe("meal dish", () => {
  const dishId = newId();
  const row = {
    ...newRowDefaults(),
    id: mealDishId("2026-12-21", "dinner", dishId),
    date: "2026-12-21",
    slot: "dinner",
    dishId,
  };

  it("accepts lunch and dinner on a real date", () => {
    expect(mealDishSchema.safeParse(row).success).toBe(true);
    const lunch = {
      ...row,
      slot: "lunch",
      id: mealDishId("2026-12-21", "lunch", dishId),
    };
    expect(mealDishSchema.safeParse(lunch).success).toBe(true);
  });

  it("rejects other slots and impossible dates", () => {
    expect(
      issuePaths(mealDishSchema.safeParse({ ...row, slot: "breakfast" })),
    ).toEqual(["slot"]);
    // The identifier check also fails: it is derived from the date.
    expect(
      issuePaths(mealDishSchema.safeParse({ ...row, date: "2026-02-30" })),
    ).toContain("date");
    expect(
      issuePaths(mealDishSchema.safeParse({ ...row, date: "21/12/2026" })),
    ).toContain("date");
  });

  it("requires the identifier derived from date, slot and dish", () => {
    expect(
      issuePaths(mealDishSchema.safeParse({ ...row, id: newId() })),
    ).toEqual(["id"]);
  });

  it("lets a conflict copy carry its own identifier", () => {
    const copy = {
      ...row,
      id: newId(),
      conflictOf: row.id,
      conflictKind: "edit",
      conflictBy: newId(),
      conflictAt: NOW,
    };
    expect(mealDishSchema.safeParse(copy).success).toBe(true);
  });
});

describe("dish category link", () => {
  it("requires the identifier derived from the pair", () => {
    const dishId = newId();
    const categoryId = newId();
    const row = {
      ...newRowDefaults(),
      id: dishCategoryId(dishId, categoryId),
      dishId,
      categoryId,
    };
    expect(dishCategorySchema.safeParse(row).success).toBe(true);
    expect(
      issuePaths(dishCategorySchema.safeParse({ ...row, id: newId() })),
    ).toEqual(["id"]);
  });
});

describe("shopping item", () => {
  const manual: ShoppingItem = {
    ...newRowDefaults(),
    id: newId(),
    kind: "manual",
    label: "Papier toilette",
    mealDishId: null,
    dishIngredientId: null,
    storeId: null,
    storeOverridden: false,
    checked: false,
    checkedAt: null,
    notUrgent: null,
    notUrgentAt: null,
    removed: null,
    removedAt: null,
  };
  const mealDish = newId();
  const ingredient = newId();
  const planned: ShoppingItem = {
    ...manual,
    id: plannedShoppingItemId(mealDish, ingredient),
    kind: "planned",
    label: null,
    mealDishId: mealDish,
    dishIngredientId: ingredient,
  };

  it("accepts a manual item with or without a store", () => {
    expect(shoppingItemSchema.safeParse(manual).success).toBe(true);
    expect(
      shoppingItemSchema.safeParse({ ...manual, storeId: newId() }).success,
    ).toBe(true);
  });

  it("rejects a manual item without label or tied to a meal", () => {
    expect(
      issuePaths(shoppingItemSchema.safeParse({ ...manual, label: null })),
    ).toEqual(["label"]);
    expect(
      issuePaths(
        shoppingItemSchema.safeParse({ ...manual, mealDishId: mealDish }),
      ),
    ).toEqual(["mealDishId"]);
    expect(
      issuePaths(
        shoppingItemSchema.safeParse({ ...manual, storeOverridden: true }),
      ),
    ).toEqual(["storeOverridden"]);
  });

  it("refuses « pas urgent » without the time of its gesture (ticket #138)", () => {
    expect(
      shoppingItemSchema.safeParse({
        ...planned,
        notUrgent: true,
        notUrgentAt: null,
        removed: null,
        removedAt: null,
      }).success,
    ).toBe(false);
    expect(
      shoppingItemSchema.safeParse({
        ...planned,
        notUrgent: false,
        notUrgentAt: null,
        removed: null,
        removedAt: null,
      }).success,
    ).toBe(false);
    expect(
      shoppingItemSchema.safeParse({
        ...planned,
        notUrgent: true,
        notUrgentAt: NOW,
      }).success,
    ).toBe(true);
  });

  it("refuses a removal from the list without the time of its gesture (ticket #159)", () => {
    for (const removed of [true, false]) {
      expect(
        shoppingItemSchema.safeParse({ ...planned, removed, removedAt: null })
          .success,
      ).toBe(false);
      expect(
        shoppingDishSchema.safeParse({
          ...newRowDefaults(),
          id: shoppingDishId(mealDish),
          mealDishId: mealDish,
          storeId: null,
          storeOverridden: false,
          checked: false,
          checkedAt: null,
          notUrgent: null,
          notUrgentAt: null,
          removed,
          removedAt: null,
        }).success,
      ).toBe(false);
    }
    expect(
      shoppingItemSchema.safeParse({
        ...planned,
        removed: true,
        removedAt: NOW,
      }).success,
    ).toBe(true);
  });

  it("accepts the state of a planned ingredient", () => {
    expect(shoppingItemSchema.safeParse(planned).success).toBe(true);
    expect(
      shoppingItemSchema.safeParse({
        ...planned,
        checked: true,
        checkedAt: NOW,
      }).success,
    ).toBe(true);
  });

  it("accepts a planned item moved to another store, or to no store", () => {
    const moved = { ...planned, storeOverridden: true, storeId: newId() };
    expect(shoppingItemSchema.safeParse(moved).success).toBe(true);
    expect(
      shoppingItemSchema.safeParse({ ...moved, storeId: null }).success,
    ).toBe(true);
  });

  it("rejects a planned item with a label, a stray store or a random identifier", () => {
    expect(
      issuePaths(shoppingItemSchema.safeParse({ ...planned, label: "Œufs" })),
    ).toEqual(["label"]);
    expect(
      issuePaths(
        shoppingItemSchema.safeParse({ ...planned, storeId: newId() }),
      ),
    ).toEqual(["storeId"]);
    expect(
      issuePaths(shoppingItemSchema.safeParse({ ...planned, id: newId() })),
    ).toEqual(["id"]);
    expect(
      issuePaths(
        shoppingItemSchema.safeParse({ ...planned, dishIngredientId: null }),
      ),
    ).toEqual(["dishIngredientId"]);
  });
});

describe("the order of creation (ticket #158)", () => {
  const meal = {
    ...newRowDefaults(),
    createdAt: NOW,
    updatedAt: NOW,
    serverVersion: 8,
    id: mealDishId(
      "2026-12-21",
      "dinner",
      "00000000-0000-4000-8000-000000000001",
    ),
    date: "2026-12-21",
    slot: "dinner",
    dishId: "00000000-0000-4000-8000-000000000001",
  };

  it("is a positive integer, null or absent", () => {
    for (const createdVersion of [7, null, undefined]) {
      expect(
        mealDishSchema.safeParse({ ...meal, createdVersion }).success,
      ).toBe(true);
    }
    for (const createdVersion of [0, 1.5, "7"]) {
      expect(
        issuePaths(mealDishSchema.safeParse({ ...meal, createdVersion })),
      ).toEqual(["createdVersion"]);
    }
  });

  it("is dropped by a device of the previous version, which keeps the row", () => {
    // The previous version's schema of the table: the same object, without
    // the column, which Zod drops instead of refusing the row.
    const previous = z.object(
      Object.fromEntries(
        Object.entries(mealDishSchema.shape).filter(
          ([name]) => name !== "createdVersion",
        ),
      ),
    );
    expect(previous.parse({ ...meal, createdVersion: 7 })).toEqual(meal);
  });
});
