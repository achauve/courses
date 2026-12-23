import { v5 as uuidv5 } from "uuid";

import type { CivilDate } from "./dates";

/**
 * Namespace of every deterministic identifier (UUID v5) of the application.
 * Changing it would change every derived identifier: never do it.
 */
export const ID_NAMESPACE = "6f1d2c1e-5b7a-4c3e-9a41-2d8f0b6e7c53";

export type MealSlot = "lunch" | "dinner";

/**
 * Identifier of a row created on this device. Rows are created offline, so
 * identifiers never come from the server (ADR 0001, § 6.1).
 */
export function newId(): string {
  return crypto.randomUUID();
}

/**
 * Identifier derived from a natural key. Two devices that create the same
 * thing offline get the same identifier, so the two creations merge instead
 * of producing a duplicate.
 */
export function deterministicId(kind: string, ...parts: string[]): string {
  return uuidv5([kind, ...parts].join(":"), ID_NAMESPACE);
}

/** A dish in a meal. The meal itself is the (date, slot) pair. */
export function mealDishId(
  date: CivilDate,
  slot: MealSlot,
  dishId: string,
): string {
  return deterministicId("meal-dish", date, slot, dishId);
}

/** The link between a dish and one of its categories. */
export function dishCategoryId(dishId: string, categoryId: string): string {
  return deterministicId("dish-category", dishId, categoryId);
}

/** The shopping state of one ingredient of one planned dish. */
export function plannedShoppingItemId(
  mealDishId: string,
  dishIngredientId: string,
): string {
  return deterministicId("shopping-item", mealDishId, dishIngredientId);
}

/** The shopping state of a planned dish without ingredient (ticket #91). */
export function shoppingDishId(mealDishId: string): string {
  return deterministicId("shopping-dish", mealDishId);
}

/**
 * The place of a label in a store (ticket #138): the same row on every
 * device, whoever places it first. `labelKey` is `normalizeLabel` of the
 * label; null store: « Sans magasin ».
 */
export function shoppingPlaceId(
  storeId: string | null,
  labelKey: string,
): string {
  return deterministicId("shopping-place", storeId ?? "no-store", labelKey);
}

/** The order of a store as a whole (ticket #138); null: « Sans magasin ». */
export function shoppingOrderId(storeId: string | null): string {
  return deterministicId("shopping-order", storeId ?? "no-store");
}

/**
 * An article the household buys regularly (ticket #164), created under a
 * label: the same row on two devices that create the same one offline.
 * `labelKey` is `normalizeLabel` of the label. Only at the creation: renamed,
 * the row keeps its identifier, which then says nothing of its label. Never
 * check it against the row.
 */
export function regularItemId(labelKey: string): string {
  return deterministicId("regular-item", labelKey);
}

/**
 * The note of a meal (ticket #179), created in a slot: the same row on two
 * devices that write one offline. Only at the creation: the meal of a note is
 * read in its `date` and `slot`, never from its identifier. Never check the
 * one against the other.
 *
 * `rank` counts the identifiers of the slot already held by a note that is
 * now in another one: 0, then 1… Every device that knows the same rows gets
 * the same one (`remarkRowOf`, `local-db/store.ts`).
 */
export function mealRemarkId(
  date: CivilDate,
  slot: MealSlot,
  rank = 0,
): string {
  const key = [date, slot, ...(rank === 0 ? [] : [String(rank)])];
  return deterministicId("meal-remark", ...key);
}

/** The one row of the settings of the household (ticket #101). */
export function householdSettingsId(): string {
  return deterministicId("household-settings");
}

/** A category of the initial set, created identically everywhere. */
export function initialCategoryId(key: string): string {
  return deterministicId("initial-category", key);
}

/**
 * The copy that keeps the set-aside version of a conflicting mutation.
 * Derived from the mutation so that a replayed mutation never creates two
 * copies (ADR 0001, § 6.1).
 */
export function conflictCopyId(mutationId: string): string {
  return deterministicId("conflict-copy", mutationId);
}
