/**
 * Demonstration data: three stores, ten dishes with their categories (the
 * two of the starting set, and two the household created) and
 * ingredients, one week of meals and a few shopping list states. The same
 * dataset seeds the local database (Dexie) and Postgres.
 *
 * Identifiers are deterministic: seeding twice writes the same rows.
 */
import { DEFAULT_COURSE, type Course } from "./courses";
import { addDays, type CivilDate } from "./dates";
import {
  deterministicId,
  dishCategoryId,
  mealDishId,
  mealRemarkId,
  plannedShoppingItemId,
  regularItemId,
  type MealSlot,
} from "./ids";
import { INITIAL_CATEGORIES } from "./initial-data";
import { normalizeLabel } from "./labels";
import {
  newRowDefaults,
  type CategoryColor,
  type CategoryIcon,
  type Dataset,
} from "./schema";

type StoreKey = "supermarche" | "marche" | "boulangerie";
type InitialKey = "rapide" | "froid";
/** Categories the demo household created: the starting set has two only. */
type OwnKey = "four" | "mijote";
type CategoryKey = InitialKey | OwnKey;

const OWN_CATEGORIES: {
  key: OwnKey;
  label: string;
  color: CategoryColor;
  icon: CategoryIcon;
}[] = [
  { key: "four", label: "Au four", color: "sage", icon: "flame" },
  { key: "mijote", label: "Mijoté", color: "plum", icon: "soup" },
];

const STORES: { key: StoreKey; label: string }[] = [
  { key: "supermarche", label: "Supermarché" },
  { key: "marche", label: "Marché" },
  { key: "boulangerie", label: "Boulangerie" },
];

interface DemoDish {
  key: string;
  name: string;
  /** A main when left out. */
  course?: Course;
  categories: CategoryKey[];
  /** Ingredient label and default store, if any. */
  ingredients: [label: string, store: StoreKey | null][];
}

const DISHES: DemoDish[] = [
  {
    key: "gratin-dauphinois",
    name: "Gratin dauphinois",
    categories: ["four"],
    ingredients: [
      ["Pommes de terre", "marche"],
      ["Crème fraîche", "supermarche"],
      ["Lait", "supermarche"],
      ["Ail", "marche"],
    ],
  },
  {
    key: "salade-nicoise",
    name: "Salade niçoise",
    categories: ["froid", "rapide"],
    ingredients: [
      ["Tomates", "supermarche"],
      ["Œufs", "supermarche"],
      ["Thon", "supermarche"],
      ["Olives noires", "marche"],
      ["Haricots verts", "marche"],
    ],
  },
  {
    key: "pates-carbonara",
    name: "Pâtes à la carbonara",
    categories: ["rapide"],
    ingredients: [
      ["Spaghetti", "supermarche"],
      ["Lardons", "supermarche"],
      ["Œufs", "supermarche"],
      ["Parmesan", "supermarche"],
    ],
  },
  {
    key: "poulet-roti",
    name: "Poulet rôti et légumes",
    categories: ["four"],
    ingredients: [
      ["Poulet fermier", "marche"],
      ["Carottes", "marche"],
      ["Pommes de terre", "marche"],
      ["Thym", null],
    ],
  },
  {
    key: "soupe-potiron",
    name: "Soupe de potiron",
    course: "starter",
    categories: ["mijote"],
    ingredients: [
      ["Potiron", "marche"],
      ["Oignons", "marche"],
      ["Crème fraîche", "supermarche"],
    ],
  },
  {
    key: "quiche-lorraine",
    name: "Quiche lorraine",
    categories: ["four"],
    ingredients: [
      ["Pâte brisée", "supermarche"],
      ["Lardons", "supermarche"],
      ["Œufs", "supermarche"],
      ["Crème fraîche", "supermarche"],
    ],
  },
  {
    key: "ratatouille",
    name: "Ratatouille",
    categories: ["mijote"],
    ingredients: [
      ["Aubergines", "marche"],
      ["Courgettes", "marche"],
      ["Poivrons", "marche"],
      ["Tomates", "marche"],
      ["Oignons", "marche"],
    ],
  },
  {
    key: "omelette-champignons",
    name: "Omelette aux champignons",
    categories: ["rapide"],
    ingredients: [
      ["Œufs", "supermarche"],
      ["Champignons de Paris", "marche"],
      ["Pain de campagne", "boulangerie"],
    ],
  },
  {
    key: "taboule",
    name: "Taboulé",
    course: "starter",
    categories: ["froid"],
    ingredients: [
      ["Semoule", "supermarche"],
      ["Tomates", "supermarche"],
      ["Concombre", "marche"],
      ["Menthe", "marche"],
      ["Citron", "marche"],
    ],
  },
  {
    key: "curry-lentilles",
    name: "Curry de lentilles",
    categories: ["mijote"],
    ingredients: [
      ["Lentilles corail", "supermarche"],
      ["Lait de coco", "supermarche"],
      ["Oignons", "marche"],
      ["Curry", null],
    ],
  },
  {
    key: "mousse-chocolat",
    name: "Mousse au chocolat",
    course: "dessert",
    categories: ["froid"],
    ingredients: [
      ["Chocolat noir", "supermarche"],
      ["Œufs", "supermarche"],
    ],
  },
];

/** Day offset from the start date, slot and dishes. Day 4 has no meal. */
const MEALS: [offset: number, slot: MealSlot, dishes: string[]][] = [
  // History: two meals before the start date.
  [-3, "dinner", ["quiche-lorraine"]],
  [-1, "lunch", ["omelette-champignons"]],
  // The week.
  [0, "lunch", ["salade-nicoise"]],
  [0, "dinner", ["gratin-dauphinois"]],
  [1, "dinner", ["pates-carbonara"]],
  [2, "lunch", ["taboule"]],
  [2, "dinner", ["soupe-potiron", "quiche-lorraine"]],
  [3, "dinner", ["poulet-roti"]],
  [5, "lunch", ["omelette-champignons"]],
  [5, "dinner", ["ratatouille"]],
  [6, "dinner", ["curry-lentilles"]],
];

/**
 * Free text entries of the meals: day offset, slot and text. Both in the
 * history, so that the week keeps its nine meals of dishes.
 */
const NOTES: [offset: number, slot: MealSlot, label: string][] = [
  [-3, "lunch", "Restaurant"],
  [-1, "dinner", "Restes"],
];

/**
 * Notes of the meals (ticket #179): under a dinner, alone in a slot without a
 * dish, and in the history.
 */
const REMARKS: [offset: number, slot: MealSlot, label: string][] = [
  [-3, "dinner", "4 personnes"],
  [3, "dinner", "6 personnes, invités"],
  [4, "lunch", "8 personnes, menu à décider"],
];

/** Regular items (ticket #164): one of them without a store. */
const REGULAR_ITEMS: [label: string, store: StoreKey | null][] = [
  ["Lait", "supermarche"],
  ["Beurre", "supermarche"],
  ["Pain de mie", "boulangerie"],
  ["Papier toilette", "supermarche"],
  ["Piles", null],
];

const demoId = (kind: string, key: string) =>
  deterministicId("demo", kind, key);
const storeId = (key: StoreKey) => demoId("store", key);
const dishId = (key: string) => demoId("dish", key);
const ingredientId = (dishKey: string, index: number) =>
  demoId("dish-ingredient", `${dishKey}/${index}`);
const categoryId = (key: CategoryKey) =>
  INITIAL_CATEGORIES.find((category) => category.key === key)?.id ??
  demoId("category", key);

/** Builds the demo dataset for the week that starts at `startDate`. */
export function buildDemoData(startDate: CivilDate): Dataset {
  const defaults = newRowDefaults();
  const mealDish = (offset: number, slot: MealSlot, dishKey: string) =>
    mealDishId(addDays(startDate, offset), slot, dishId(dishKey));

  const carbonara = mealDish(1, "dinner", "pates-carbonara");
  const nicoise = mealDish(0, "lunch", "salade-nicoise");
  // Ingredient indexes in DISHES: "Œufs" is the third one of the carbonara,
  // "Tomates" the first one of the salade niçoise.
  const carbonaraEggs = ingredientId("pates-carbonara", 2);
  const nicoiseTomatoes = ingredientId("salade-nicoise", 0);

  return {
    categories: [
      ...INITIAL_CATEGORIES,
      ...OWN_CATEGORIES.map((own) => ({ ...own, id: categoryId(own.key) })),
    ].map(({ id, label, color, icon }) => ({
      ...defaults,
      id,
      label,
      color,
      icon,
    })),
    dishes: DISHES.map((dish) => ({
      ...defaults,
      id: dishId(dish.key),
      name: dish.name,
      recipeUrl: null,
      defaultStoreId: null,
      mergedInto: null,
      course: dish.course ?? DEFAULT_COURSE,
    })),
    stores: STORES.map((store, index) => ({
      ...defaults,
      id: storeId(store.key),
      label: store.label,
      position: index + 1,
    })),
    regularItems: REGULAR_ITEMS.map(([label, store], index) => ({
      ...defaults,
      id: regularItemId(normalizeLabel(label)),
      label,
      storeId: store === null ? null : storeId(store),
      position: index + 1,
      positionChosenAt: `${startDate}T07:00:00.000Z`,
    })),
    dishCategories: DISHES.flatMap((dish) =>
      dish.categories.map((category) => ({
        ...defaults,
        id: dishCategoryId(dishId(dish.key), categoryId(category)),
        dishId: dishId(dish.key),
        categoryId: categoryId(category),
      })),
    ),
    dishIngredients: DISHES.flatMap((dish) =>
      dish.ingredients.map(([label, store], index) => ({
        ...defaults,
        id: ingredientId(dish.key, index),
        dishId: dishId(dish.key),
        label,
        position: index + 1,
        defaultStoreId: store === null ? null : storeId(store),
      })),
    ),
    mealDishes: MEALS.flatMap(([offset, slot, dishes]) =>
      dishes.map((dishKey) => ({
        ...defaults,
        id: mealDish(offset, slot, dishKey),
        date: addDays(startDate, offset),
        slot,
        dishId: dishId(dishKey),
      })),
    ),
    mealNotes: NOTES.map(([offset, slot, label]) => ({
      ...defaults,
      id: demoId("meal-note", `${offset}/${slot}`),
      date: addDays(startDate, offset),
      slot,
      label,
    })),
    mealRemarks: REMARKS.map(([offset, slot, label]) => {
      const date = addDays(startDate, offset);
      return { ...defaults, id: mealRemarkId(date, slot), date, slot, label };
    }),
    shoppingItems: [
      // Two articles typed by hand, one of them already bought.
      {
        ...defaults,
        id: demoId("shopping-item", "papier-toilette"),
        kind: "manual",
        label: "Papier toilette",
        mealDishId: null,
        dishIngredientId: null,
        storeId: storeId("supermarche"),
        storeOverridden: false,
        checked: false,
        checkedAt: null,
        notUrgent: null,
        notUrgentAt: null,
        removed: null,
        removedAt: null,
      },
      {
        ...defaults,
        id: demoId("shopping-item", "baguette"),
        kind: "manual",
        label: "Baguette",
        mealDishId: null,
        dishIngredientId: null,
        storeId: storeId("boulangerie"),
        storeOverridden: false,
        checked: true,
        checkedAt: `${startDate}T08:30:00.000Z`,
        notUrgent: null,
        notUrgentAt: null,
        removed: null,
        removedAt: null,
      },
      // The eggs of the carbonara are already bought.
      {
        ...defaults,
        id: plannedShoppingItemId(carbonara, carbonaraEggs),
        kind: "planned",
        label: null,
        mealDishId: carbonara,
        dishIngredientId: carbonaraEggs,
        storeId: null,
        storeOverridden: false,
        checked: true,
        checkedAt: `${startDate}T08:35:00.000Z`,
        notUrgent: null,
        notUrgentAt: null,
        removed: null,
        removedAt: null,
      },
      // This week the tomatoes of the salade niçoise come from the market,
      // without changing the default store of the ingredient.
      {
        ...defaults,
        id: plannedShoppingItemId(nicoise, nicoiseTomatoes),
        kind: "planned",
        label: null,
        mealDishId: nicoise,
        dishIngredientId: nicoiseTomatoes,
        storeId: storeId("marche"),
        storeOverridden: true,
        checked: false,
        checkedAt: null,
        notUrgent: null,
        notUrgentAt: null,
        removed: null,
        removedAt: null,
      },
    ],
    // Every demo dish has ingredients: no line of a dish of its own.
    shoppingDishes: [],
    shoppingPlaces: [],
    shoppingOrders: [],
    // No default store: the household chooses it (ticket #101).
    householdSettings: [],
  };
}
