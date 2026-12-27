/**
 * Validation schemas and TypeScript types of the synchronised rows, shared by
 * the client and the server.
 *
 * Rows use the same camelCase property names in the local database, in sync
 * payloads and in the application code; only Postgres uses snake_case
 * (see `toSqlName` in ./tables).
 */
import { z } from "zod";

import {
  dishCategoryId,
  householdSettingsId,
  mealDishId,
  plannedShoppingItemId,
  shoppingDishId,
  shoppingOrderId,
  shoppingPlaceId,
} from "./ids";
import { COURSES } from "./courses";
import { MAX_PLAN_LENGTH } from "./plan-length";
import { isRecipeUrl, RECIPE_URL_MAX_LENGTH } from "./recipe-url";
import type { TableName } from "./tables";

export const LABEL_MAX_LENGTH = 120;
export const MEAL_SLOTS = ["lunch", "dinner"] as const;
export const CONFLICT_KINDS = ["edit", "delete"] as const;
export const SHOPPING_ITEM_KINDS = ["planned", "manual"] as const;
/**
 * Hues of the category tags, in the order the palette shows them (design
 * tokens `--tag-<hue>`). A new category gets the least used one.
 */
export const CATEGORY_COLORS = [
  "sage",
  "sand",
  "clay",
  "sky",
  "plum",
  "honey",
] as const;
/**
 * Pictograms a category may be given (Lucide icon names), or none. A later
 * version of the application may know more: see `storedCategoryIconSchema`.
 */
export const CATEGORY_ICONS = [
  "zap",
  "clock",
  "hourglass",
  "snowflake",
  "leaf",
  "flame",
  "star",
  "users",
  "soup",
  "carrot",
] as const;

export const idSchema = z.uuid();
/** Calendar date without time zone, "YYYY-MM-DD". */
export const civilDateSchema = z.iso.date();
/**
 * Instant, ISO 8601 with an offset ("2026-12-19T18:42:00.000Z"). Its year has
 * four digits, in UTC, as the server gives it back.
 */
export const timestampSchema = z.iso
  .datetime({ offset: true })
  .refine(hasFourDigitYearInUtc, "The year must be between 1 and 9999");

function hasFourDigitYearInUtc(value: string): boolean {
  const year = new Date(value).getUTCFullYear();
  return year >= 1 && year <= 9999;
}

/** Free text typed by the household: trimmed, never empty. */
export const labelSchema = z.string().trim().min(1).max(LABEL_MAX_LENGTH);
export const mealSlotSchema = z.enum(MEAL_SLOTS);
export const conflictKindSchema = z.enum(CONFLICT_KINDS);
export const shoppingItemKindSchema = z.enum(SHOPPING_ITEM_KINDS);
export const categoryColorSchema = z.enum(CATEGORY_COLORS);
export const categoryIconSchema = z.enum(CATEGORY_ICONS);
/**
 * The pictogram of a category as a device holds it: one of `CATEGORY_ICONS`,
 * or a name only a later version knows (ticket #95). Such a row is stored
 * and synced as it is, shown without pictogram, and nothing writes over it
 * unless someone chooses another one. Only the server keeps to the closed
 * list (`isCategoryIcon`), since it is always the latest version.
 */
export const storedCategoryIconSchema = z.string().trim().min(1).max(40);

/** True for a pictogram this version knows how to draw. */
export function isCategoryIcon(value: unknown): value is CategoryIcon {
  return (CATEGORY_ICONS as readonly unknown[]).includes(value);
}

/**
 * Columns shared by every synchronised row, as seen on a device.
 * `createdAt`, `updatedAt` and `serverVersion` are set by the server: they are
 * null until the row has been synchronised once.
 */
const syncShape = {
  id: idSchema,
  createdAt: timestampSchema.nullable(),
  updatedAt: timestampSchema.nullable(),
  serverVersion: z.number().int().positive().nullable(),
  /** Logical deletion: rows are never physically deleted. */
  deletedAt: timestampSchema.nullable(),
  /** For a conflict copy: the row it was copied from. */
  conflictOf: idSchema.nullable(),
  conflictKind: conflictKindSchema.nullable(),
  /** Author of the set-aside version, or of the refused deletion. */
  conflictBy: idSchema.nullable(),
  /** When that author acted, on their device. */
  conflictAt: timestampSchema.nullable(),
};

/**
 * The order of creation of a row on the server (ticket #158, `tables.ts`),
 * on the tables that have it: written by the server only, like `createdAt`.
 * Null, or absent, for a row not synchronised yet or of before the column:
 * a row created on this device, stored before it, or read from a server of
 * the previous version, has none.
 */
const createdVersionShape = {
  createdVersion: z.number().int().positive().nullish(),
};

/** Server-set columns of a row that has been synchronised at least once. */
export const syncedMetaSchema = z.object({
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  serverVersion: z.number().int().positive(),
});

export type Synced<Row> = Row & z.infer<typeof syncedMetaSchema>;

interface ConflictMarker {
  conflictOf: string | null;
  conflictKind: (typeof CONFLICT_KINDS)[number] | null;
  conflictBy: string | null;
  conflictAt: string | null;
}

/**
 * A row is either not in conflict (all four columns empty), a conflict copy
 * (kind "edit", pointing to its original) or a row kept despite a concurrent
 * deletion (kind "delete", no original).
 */
function checkConflictMarker(row: ConflictMarker, ctx: z.RefinementCtx): void {
  const issue = (path: keyof ConflictMarker, message: string) =>
    ctx.addIssue({ code: "custom", path: [path], message });

  if (row.conflictKind === null) {
    if (row.conflictOf !== null)
      issue("conflictOf", "A row without conflict has no original");
    if (row.conflictBy !== null)
      issue("conflictBy", "A row without conflict has no author");
    if (row.conflictAt !== null)
      issue("conflictAt", "A row without conflict has no date");
    return;
  }
  if (row.conflictBy === null)
    issue("conflictBy", "A conflict needs an author");
  if (row.conflictAt === null) issue("conflictAt", "A conflict needs a date");
  if (row.conflictKind === "edit" && row.conflictOf === null) {
    issue("conflictOf", "A conflict copy points to its original");
  }
  if (row.conflictKind === "delete" && row.conflictOf !== null) {
    issue("conflictOf", "A delete conflict is flagged on the row itself");
  }
}

/** Conflict copies get an identifier of their own: only originals are checked. */
function checkDeterministicId(
  row: { id: string; conflictOf: string | null },
  expected: string,
  ctx: z.RefinementCtx,
): void {
  if (row.conflictOf === null && row.id !== expected) {
    ctx.addIssue({
      code: "custom",
      path: ["id"],
      message: "The identifier must be derived from the natural key",
    });
  }
}

// --- Category -------------------------------------------------------------

export const categoryFieldsSchema = z.object({
  label: labelSchema,
  color: categoryColorSchema,
  icon: storedCategoryIconSchema.nullable(),
});

export const categorySchema = z
  .object({ ...syncShape, ...categoryFieldsSchema.shape })
  .superRefine(checkConflictMarker);

// --- Dish -----------------------------------------------------------------

/** An http or https address, as `parseRecipeUrlInput` stores it. */
export const recipeUrlSchema = z
  .string()
  .max(RECIPE_URL_MAX_LENGTH)
  .refine(isRecipeUrl, "Only http and https addresses are accepted");

export const dishFieldsSchema = z.object({
  name: labelSchema,
  /** Link to a recipe, if any. */
  recipeUrl: recipeUrlSchema.nullable(),
  course: z.enum(COURSES),
  /** Usual store when the dish has no ingredient (ticket #124). */
  defaultStoreId: idSchema.nullable(),
  /** The dish that replaces this one once deleted (ticket #275). */
  mergedInto: idSchema.nullable(),
});

export const dishSchema = z
  .object({ ...syncShape, ...dishFieldsSchema.shape })
  .superRefine(checkConflictMarker);

// --- Store ----------------------------------------------------------------

export const storeFieldsSchema = z.object({
  label: labelSchema,
  /** Display order, ascending. Insert between two stores with a midpoint. */
  position: z.number().finite(),
});

export const storeSchema = z
  .object({ ...syncShape, ...storeFieldsSchema.shape })
  .superRefine(checkConflictMarker);

// --- Regular item ---------------------------------------------------------

/** An article the household buys again and again (ticket #164). */
export const regularItemFieldsSchema = z.object({
  label: labelSchema,
  /** Null: « Sans magasin ». */
  storeId: idSchema.nullable(),
  /** Order of the household, ascending; fractional. */
  position: z.number().finite(),
  /** When the place was chosen, on the device. */
  positionChosenAt: timestampSchema,
});

/**
 * The identifier is not checked: it derives from the label the row was
 * created with (`regularItemId`), which a rename leaves behind.
 */
export const regularItemSchema = z
  .object({ ...syncShape, ...regularItemFieldsSchema.shape })
  .superRefine(checkConflictMarker);

// --- Dish ↔ category link -------------------------------------------------

export const dishCategoryFieldsSchema = z.object({
  dishId: idSchema,
  categoryId: idSchema,
});

export const dishCategorySchema = z
  .object({ ...syncShape, ...dishCategoryFieldsSchema.shape })
  .superRefine((row, ctx) => {
    checkConflictMarker(row, ctx);
    checkDeterministicId(row, dishCategoryId(row.dishId, row.categoryId), ctx);
  });

// --- Dish ingredient ------------------------------------------------------

export const dishIngredientFieldsSchema = z.object({
  dishId: idSchema,
  /** Free text: no quantity, no unit, no shared ingredient catalogue. */
  label: labelSchema,
  /** Order inside the dish, ascending. */
  position: z.number().finite(),
  /** Store where this ingredient is usually bought, if any. */
  defaultStoreId: idSchema.nullable(),
});

export const dishIngredientSchema = z
  .object({ ...syncShape, ...dishIngredientFieldsSchema.shape })
  .superRefine(checkConflictMarker);

// --- Meal dish ------------------------------------------------------------

/**
 * One dish in one meal. A meal is the (date, slot) pair: it has no row of its
 * own and exists as soon as one dish is planned in it.
 */
export const mealDishFieldsSchema = z.object({
  date: civilDateSchema,
  slot: mealSlotSchema,
  dishId: idSchema,
});

export const mealDishSchema = z
  .object({
    ...syncShape,
    ...createdVersionShape,
    ...mealDishFieldsSchema.shape,
  })
  .superRefine((row, ctx) => {
    checkConflictMarker(row, ctx);
    checkDeterministicId(row, mealDishId(row.date, row.slot, row.dishId), ctx);
  });

// --- Meal note ------------------------------------------------------------

/**
 * A line of free text in a meal, next to its dishes ("Restaurant",
 * "Restes"): no ingredients, no categories, nothing on the shopping list.
 * Its identifier is random: two notes added to the same meal on two devices
 * are two lines, and its text can be corrected.
 */
export const mealNoteFieldsSchema = z.object({
  date: civilDateSchema,
  slot: mealSlotSchema,
  label: labelSchema,
});

export const mealNoteSchema = z
  .object({ ...syncShape, ...mealNoteFieldsSchema.shape })
  .superRefine(checkConflictMarker);

// --- Meal remark ----------------------------------------------------------

/**
 * The note of a meal (ticket #179), « note » in the interface, where a
 * `mealNotes` row is a « texte libre ». One per meal: its identifier comes
 * from the date and the slot, at the creation only (`mealRemarkId`). A row
 * whose identifier says another meal is valid: never check it, a device that
 * did would refuse a whole pull once notes move with their meal (#180).
 */
export const mealRemarkFieldsSchema = z.object({
  date: civilDateSchema,
  slot: mealSlotSchema,
  label: labelSchema,
});

export const mealRemarkSchema = z
  .object({ ...syncShape, ...mealRemarkFieldsSchema.shape })
  .superRefine(checkConflictMarker);

// --- Shopping item --------------------------------------------------------

/**
 * Stored part of the shopping list. The list itself is computed from the
 * planned meals (see ./shopping-list); a row only exists for:
 * - "manual": an article typed by the household;
 * - "planned": the state of one ingredient of one planned dish, created the
 *   first time someone checks it or moves it to another store.
 */
export const shoppingItemFieldsSchema = z.object({
  kind: shoppingItemKindSchema,
  /** Manual items only; a planned item shows the label of its ingredient. */
  label: labelSchema.nullable(),
  mealDishId: idSchema.nullable(),
  dishIngredientId: idSchema.nullable(),
  /**
   * Manual item: its store. Planned item: the store it was moved to, used
   * only when `storeOverridden` is true.
   */
  storeId: idSchema.nullable(),
  /** Planned items: true once moved away from the ingredient's default store. */
  storeOverridden: z.boolean(),
  checked: z.boolean(),
  /** When the last check or uncheck gesture was made, on the device. */
  checkedAt: timestampSchema.nullable(),
  /**
   * Not urgent for this list (ticket #138); null: never set. Counts only
   * while set after the last check or uncheck (`isNotUrgent`).
   */
  notUrgent: z.boolean().nullable(),
  /** When « pas urgent » was last set or taken off, on the device. */
  notUrgentAt: timestampSchema.nullable(),
  /**
   * Taken out of the list (ticket #159), an article of the menu only; null:
   * never set, false: put back. Counts only while set after the last check
   * or uncheck and the last « pas urgent » (`isRemoved`).
   */
  removed: z.boolean().nullable(),
  /** When it was last taken out or put back, on the device. */
  removedAt: timestampSchema.nullable(),
});

export const shoppingItemSchema = z
  .object({
    ...syncShape,
    ...createdVersionShape,
    ...shoppingItemFieldsSchema.shape,
  })
  .superRefine((row, ctx) => {
    checkConflictMarker(row, ctx);
    checkTimed(row, "notUrgent", "notUrgentAt", ctx);
    checkTimed(row, "removed", "removedAt", ctx);
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });

    if (row.kind === "manual") {
      if (row.label === null) issue("label", "A manual item needs a label");
      if (row.mealDishId !== null)
        issue("mealDishId", "A manual item has no meal");
      if (row.dishIngredientId !== null) {
        issue("dishIngredientId", "A manual item has no ingredient");
      }
      if (row.storeOverridden)
        issue("storeOverridden", "A manual item has no default store");
      return;
    }
    if (row.label !== null)
      issue("label", "A planned item takes its label from the ingredient");
    if (row.mealDishId === null)
      issue("mealDishId", "A planned item needs its meal dish");
    if (row.dishIngredientId === null) {
      issue("dishIngredientId", "A planned item needs its ingredient");
    }
    if (!row.storeOverridden && row.storeId !== null) {
      issue("storeId", "A planned item only has a store once moved");
    }
    if (row.mealDishId !== null && row.dishIngredientId !== null) {
      checkDeterministicId(
        row,
        plannedShoppingItemId(row.mealDishId, row.dishIngredientId),
        ctx,
      );
    }
  });

// --- Shopping dish --------------------------------------------------------

/**
 * The state, in the shopping list, of a planned dish that has no ingredient:
 * the list shows the dish itself, under its name (ticket #91). Like a planned
 * item, the row exists only once the household checks or moves the line.
 */
export const shoppingDishFieldsSchema = z.object({
  mealDishId: idSchema,
  /**
   * The store it was moved to. Null: the default store of the household,
   * unless `storeOverridden` (then « Sans magasin »).
   */
  storeId: idSchema.nullable(),
  /** Put in a store by hand, « Sans magasin » included (ticket #101). */
  storeOverridden: z.boolean(),
  checked: z.boolean(),
  /** When the last check or uncheck gesture was made, on the device. */
  checkedAt: timestampSchema.nullable(),
  /**
   * Not urgent for this list (ticket #138); null: never set. Counts only
   * while set after the last check or uncheck (`isNotUrgent`).
   */
  notUrgent: z.boolean().nullable(),
  /** When « pas urgent » was last set or taken off, on the device. */
  notUrgentAt: timestampSchema.nullable(),
  /**
   * Taken out of the list (ticket #159), an article of the menu only; null:
   * never set, false: put back. Counts only while set after the last check
   * or uncheck and the last « pas urgent » (`isRemoved`).
   */
  removed: z.boolean().nullable(),
  /** When it was last taken out or put back, on the device. */
  removedAt: timestampSchema.nullable(),
});

export const shoppingDishSchema = z
  .object({ ...syncShape, ...shoppingDishFieldsSchema.shape })
  .superRefine((row, ctx) => {
    checkConflictMarker(row, ctx);
    checkTimed(row, "notUrgent", "notUrgentAt", ctx);
    checkTimed(row, "removed", "removedAt", ctx);
    checkDeterministicId(row, shoppingDishId(row.mealDishId), ctx);
  });

/**
 * A value of a last-gesture group is never without the time of its gesture
 * (ticket #138): « pas urgent », a place, a return to the order of
 * addition. A creation
 * that would give one with a null time is refused, not read as no gesture.
 */
function checkTimed(
  row: Record<string, unknown>,
  value: string,
  time: string,
  ctx: z.RefinementCtx,
): void {
  if (row[value] !== null && row[time] === null) {
    ctx.addIssue({
      code: "custom",
      path: [time],
      message: `${value} needs the time of its gesture`,
    });
  }
}

// --- Order of the shopping list (ticket #138) ------------------------------

/** Longest `normalizeLabel` of a label: NFKC may lengthen a label a little. */
export const LABEL_KEY_MAX_LENGTH = 4 * LABEL_MAX_LENGTH;

/** The place of a label in a store, chosen by hand. */
export const shoppingPlaceFieldsSchema = z.object({
  /** Null: « Sans magasin ». */
  storeId: idSchema.nullable(),
  /** `normalizeLabel` of the label. */
  labelKey: z.string().min(1).max(LABEL_KEY_MAX_LENGTH),
  /** Fractional; null: no place. */
  position: z.number().finite().nullable(),
  /** When the place was chosen, on the device. */
  positionChosenAt: timestampSchema.nullable(),
});

export const shoppingPlaceSchema = z
  .object({ ...syncShape, ...shoppingPlaceFieldsSchema.shape })
  .superRefine((row, ctx) => {
    checkConflictMarker(row, ctx);
    checkTimed(row, "position", "positionChosenAt", ctx);
    checkDeterministicId(row, shoppingPlaceId(row.storeId, row.labelKey), ctx);
  });

/**
 * The order of a store as a whole: when it last went back to the order of
 * addition (ticket #158; to A to Z before it).
 */
export const shoppingOrderFieldsSchema = z.object({
  /** Null: « Sans magasin ». */
  storeId: idSchema.nullable(),
  /** The places chosen before it no longer count; null: none. */
  resetAt: timestampSchema.nullable(),
  /** When « Revenir à l'ordre d'ajout » (or its undo) was chosen. */
  resetChosenAt: timestampSchema.nullable(),
});

export const shoppingOrderSchema = z
  .object({ ...syncShape, ...shoppingOrderFieldsSchema.shape })
  .superRefine((row, ctx) => {
    checkConflictMarker(row, ctx);
    checkTimed(row, "resetAt", "resetChosenAt", ctx);
    checkDeterministicId(row, shoppingOrderId(row.storeId), ctx);
  });

// --- Household settings ---------------------------------------------------

/**
 * What the household sets once for the whole application (ticket #101): one
 * row, of a fixed identifier.
 */
export const householdSettingsFieldsSchema = z.object({
  /** Where the planned dishes without ingredient go; null: no store. */
  defaultStoreId: idSchema.nullable(),
  /** When the default store was last chosen, on the device. */
  defaultStoreChosenAt: timestampSchema.nullable(),
  /**
   * Days of the planned period (ticket #127). Any whole number of days of a
   * month is accepted, not only the ones the screen offers: a length added
   * later must not make a device of before refuse the row.
   */
  planLength: z.number().int().min(1).max(MAX_PLAN_LENGTH).nullable(),
  /** When the length of the period was last chosen, on the device. */
  planLengthChosenAt: timestampSchema.nullable(),
});

export const householdSettingsSchema = z
  .object({ ...syncShape, ...householdSettingsFieldsSchema.shape })
  .superRefine((row, ctx) => {
    checkConflictMarker(row, ctx);
    checkDeterministicId(row, householdSettingsId(), ctx);
  });

// --- Catalogue ------------------------------------------------------------

/** Row schema of each synchronised table. */
export const ROW_SCHEMAS = {
  categories: categorySchema,
  dishes: dishSchema,
  stores: storeSchema,
  regularItems: regularItemSchema,
  dishCategories: dishCategorySchema,
  dishIngredients: dishIngredientSchema,
  mealDishes: mealDishSchema,
  shoppingItems: shoppingItemSchema,
  mealNotes: mealNoteSchema,
  mealRemarks: mealRemarkSchema,
  shoppingDishes: shoppingDishSchema,
  shoppingPlaces: shoppingPlaceSchema,
  shoppingOrders: shoppingOrderSchema,
  householdSettings: householdSettingsSchema,
} as const satisfies Record<TableName, z.ZodType>;

export type Category = z.infer<typeof categorySchema>;
export type CategoryColor = (typeof CATEGORY_COLORS)[number];
export type CategoryIcon = (typeof CATEGORY_ICONS)[number];
export type Dish = z.infer<typeof dishSchema>;
export type Store = z.infer<typeof storeSchema>;
export type RegularItem = z.infer<typeof regularItemSchema>;
export type DishCategory = z.infer<typeof dishCategorySchema>;
export type DishIngredient = z.infer<typeof dishIngredientSchema>;
export type MealDish = z.infer<typeof mealDishSchema>;
export type ShoppingItem = z.infer<typeof shoppingItemSchema>;
export type MealNote = z.infer<typeof mealNoteSchema>;
export type MealRemark = z.infer<typeof mealRemarkSchema>;
export type ShoppingDish = z.infer<typeof shoppingDishSchema>;
export type HouseholdSettings = z.infer<typeof householdSettingsSchema>;
export type ShoppingPlace = z.infer<typeof shoppingPlaceSchema>;
export type ShoppingOrder = z.infer<typeof shoppingOrderSchema>;

export type ConflictKind = z.infer<typeof conflictKindSchema>;
export type ShoppingItemKind = z.infer<typeof shoppingItemKindSchema>;

/** Row type of each synchronised table. */
export type Rows = {
  [Table in TableName]: z.infer<(typeof ROW_SCHEMAS)[Table]>;
};

/**
 * Business fields of each table: a row without its sync columns, nor the
 * columns only the server writes.
 */
export type Fields = {
  [Table in TableName]: Omit<
    Rows[Table],
    keyof typeof syncShape | keyof typeof createdVersionShape
  >;
};

/** Every row of the model, by table. */
export type Dataset = { [Table in TableName]: Rows[Table][] };

/** Sync columns of a row created on this device and not yet synchronised. */
export function newRowDefaults(): Pick<
  Category,
  | "createdAt"
  | "updatedAt"
  | "serverVersion"
  | "deletedAt"
  | "conflictOf"
  | "conflictKind"
  | "conflictBy"
  | "conflictAt"
> {
  return {
    createdAt: null,
    updatedAt: null,
    serverVersion: null,
    deletedAt: null,
    conflictOf: null,
    conflictKind: null,
    conflictBy: null,
    conflictAt: null,
  };
}

/** True for a row that is neither deleted nor a conflict copy. */
export function isLiveOriginal(row: {
  deletedAt: string | null;
  conflictOf: string | null;
}) {
  return row.deletedAt === null && row.conflictOf === null;
}
