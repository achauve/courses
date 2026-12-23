import { describe, expect, it } from "vitest";

import {
  MAX_SUGGESTIONS,
  rememberItems,
  suggestItems,
  type RememberedItem,
} from "./item-memory";
import { newRowDefaults, type ShoppingItem } from "./schema";

let next = 0;
/** When each row was added, by identifier. */
const addedAt = new Map<string, number>();

/** An article typed by hand, added at `at` (any increasing number). */
function manual(
  label: string,
  at: number,
  fields: Partial<ShoppingItem> = {},
): ShoppingItem {
  next += 1;
  addedAt.set(`item-${next}`, at);
  return {
    ...newRowDefaults(),
    id: `item-${next}`,
    kind: "manual",
    label,
    mealDishId: null,
    dishIngredientId: null,
    storeId: null,
    storeOverridden: false,
    checked: true,
    checkedAt: "2024-03-02T10:00:00.000Z",
    notUrgent: null,
    notUrgentAt: null,
    removed: null,
    removedAt: null,
    ...fields,
  };
}

const remember = (items: ShoppingItem[]) =>
  rememberItems(items, (item) => addedAt.get(item.id)!);

const labels = (items: RememberedItem[]) => items.map((item) => item.label);

describe("the memory of the articles typed by hand (ticket #139)", () => {
  it("keeps every article typed by hand, bought long ago or not", () => {
    const memory = remember([
      manual("Lessive", 1, { checked: false, checkedAt: null }),
      manual("Éponges", 2),
    ]);
    expect(labels(memory).sort()).toEqual(["Lessive", "Éponges"]);
  });

  it("keeps an article bought, then cleared from its store (ticket #162)", () => {
    const memory = remember([
      manual("Lessive", 1, { deletedAt: "2024-03-02T11:00:00.000Z" }),
      manual("Lessive", 2, { deletedAt: "2024-03-09T11:00:00.000Z" }),
    ]);
    expect(memory).toMatchObject([{ label: "Lessive", count: 2 }]);
  });

  it("leaves out the articles deleted while to buy and the conflict copies", () => {
    const kept = manual("Piles", 1);
    const memory = remember([
      kept,
      manual("Pils", 2, {
        checked: false,
        checkedAt: null,
        deletedAt: "2024-03-02T10:00:00.000Z",
      }),
      manual("Piles rechargeables", 3, {
        conflictOf: kept.id,
        conflictKind: "edit",
        conflictBy: "device-b",
        conflictAt: "2024-03-02T10:00:00.000Z",
      }),
    ]);
    expect(labels(memory)).toEqual(["Piles"]);
  });

  it("leaves out the ingredients of the planned dishes", () => {
    const memory = remember([
      {
        ...manual("Riz", 1),
        kind: "planned",
        label: null,
        mealDishId: "meal-dish",
        dishIngredientId: "line",
      },
    ]);
    expect(memory).toEqual([]);
  });

  it("merges two writings of one label, and keeps the last one and its store", () => {
    const memory = remember([
      manual("café moulu", 1, { storeId: "store-a" }),
      manual("Café Moulu", 3, { storeId: "store-b" }),
      manual("Café moulu", 2, { storeId: "store-c" }),
    ]);
    expect(memory).toEqual([
      {
        key: "café moulu",
        label: "Café Moulu",
        search: "cafe moulu",
        storeId: "store-b",
        count: 3,
      },
    ]);
  });

  it("keeps the accents apart, as the list does", () => {
    const memory = remember([manual("Pâte", 1), manual("Pate", 2)]);
    expect(labels(memory)).toEqual(["Pate", "Pâte"]);
  });

  it("puts the most often added first, then the most recent", () => {
    const memory = remember([
      manual("Sel", 1),
      manual("Sucre", 2),
      manual("Sel", 3),
      manual("Savon", 4),
      manual("Sacs", 5),
    ]);
    expect(labels(memory)).toEqual(["Sel", "Sacs", "Savon", "Sucre"]);
  });
});

describe("the suggestions for what is typed (ticket #139)", () => {
  const memory = remember([
    manual("Pain de mie", 1),
    manual("Pain de mie", 2),
    manual("Pain de mie", 3),
    manual("Épinards", 4),
    manual("Papier toilette", 5),
    manual("Papier toilette", 6),
    manual("Chapelure", 7),
    manual("Œufs", 8),
    manual("Sac poubelle", 9),
    manual("Pâtes", 10),
    manual("Spaghetti", 11),
  ]);
  const none = new Set<string>();

  it("offers nothing while nothing is typed", () => {
    expect(suggestItems(memory, "", none)).toEqual([]);
    expect(suggestItems(memory, "   ", none)).toEqual([]);
  });

  it("finds without case nor accents, ligatures spelled out", () => {
    expect(labels(suggestItems(memory, "EPI", none))).toEqual(["Épinards"]);
    expect(labels(suggestItems(memory, "oeu", none))).toEqual(["Œufs"]);
    expect(labels(suggestItems(memory, "pât", none))).toContain("Pâtes");
  });

  it("puts a word that starts with the text first, then the text elsewhere", () => {
    // « Spaghetti », the most recent, holds « pa » only inside a word.
    expect(labels(suggestItems(memory, "pa", none))).toEqual([
      "Pain de mie",
      "Papier toilette",
      "Pâtes",
      "Spaghetti",
    ]);
  });

  it("counts the start of any word, not only of the label", () => {
    expect(labels(suggestItems(memory, "poub", none))).toEqual([
      "Sac poubelle",
    ]);
    expect(labels(suggestItems(memory, "mie", none))).toEqual(["Pain de mie"]);
  });

  it("finds a text met only inside words, in the order of the memory", () => {
    expect(labels(suggestItems(memory, "ap", none))).toEqual([
      "Papier toilette",
      "Chapelure",
    ]);
  });

  it("leaves out an article still to buy in the list", () => {
    expect(
      labels(suggestItems(memory, "pa", new Set(["pain de mie", "pâtes"]))),
    ).toEqual(["Papier toilette", "Spaghetti"]);
  });

  it("offers six at most, the best of each group first", () => {
    const many = remember(
      Array.from({ length: 10 }, (_, index) =>
        manual(`Biscuits ${index}`, index),
      ),
    );
    const found = suggestItems(many, "bis", none);
    expect(found).toHaveLength(MAX_SUGGESTIONS);
    expect(labels(found)).toEqual([
      "Biscuits 9",
      "Biscuits 8",
      "Biscuits 7",
      "Biscuits 6",
      "Biscuits 5",
      "Biscuits 4",
    ]);
  });

  it("fills up with the text found elsewhere when few words start with it", () => {
    const found = suggestItems(
      remember([
        manual("Thé noir", 1),
        manual("Menthe", 2),
        manual("Thermos", 3),
      ]),
      "the",
      none,
    );
    expect(labels(found)).toEqual(["Thermos", "Thé noir", "Menthe"]);
  });
});
