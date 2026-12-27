/**
 * Actions on several dishes at once, from the table (ticket #107): add or
 * take off a category, set the course, delete. Each one is a single gesture,
 * made of the ordinary writes of the dish form, in one transaction: all or
 * nothing. A dish that would not change is not written.
 *
 * Each action returns what it changed, so that « Annuler » can put back the
 * state of before, and only where nothing has changed since.
 */
import type { Course } from "@/lib/model/courses";
import type { CivilDate } from "@/lib/model/dates";
import { dishCategoryId } from "@/lib/model/ids";
import { shownDishOf } from "@/lib/model/merged-dishes";
import type { MealDish } from "@/lib/model/schema";

import { isUpcoming } from "./queries";
import { RowNotFoundError, type WriteContext } from "./write";

/** The rows a bulk action writes. */
export type BulkTable = "dishes" | "dishCategories" | "mealDishes";

/**
 * Values of a row before or after an action, for what it changed only:
 * `deleted` for its deletion mark (an absent row counts as deleted), `course`
 * for the course of a dish.
 */
export interface BulkValues {
  deleted?: boolean;
  course?: Course;
}

/** One row changed by a bulk action. */
export interface BulkChange {
  table: BulkTable;
  id: string;
  /** The dish of the row (the row itself for a dish). */
  dishId: string;
  before: BulkValues;
  after: BulkValues;
}

export interface BulkResult {
  /** How many dishes the action really changed. */
  count: number;
  /** What it changed, for `undo`. Empty when nothing changed. */
  changes: BulkChange[];
}

const isLive = (row: { deletedAt: string | null }) => row.deletedAt === null;

/**
 * The dishes of `dishIds` still there, once each. A dish deleted meanwhile,
 * here or on the other device, is left out: an action never brings one back.
 */
async function liveDishes(tx: WriteContext, dishIds: readonly string[]) {
  const dishes = [];
  for (const id of new Set(dishIds)) {
    const dish = await tx.get("dishes", id);
    if (dish === undefined) throw new RowNotFoundError("dishes", id);
    if (isLive(dish)) dishes.push(dish);
  }
  return dishes;
}

async function liveCategory(tx: WriteContext, categoryId: string) {
  const category = await tx.get("categories", categoryId);
  if (category === undefined || !isLive(category)) {
    throw new RowNotFoundError("categories", categoryId);
  }
}

const result = (changes: BulkChange[]): BulkResult => ({
  count: new Set(changes.map((change) => change.dishId)).size,
  changes,
});

/** Adds a category to the dishes that do not have it yet. */
export async function addCategory(
  tx: WriteContext,
  dishIds: readonly string[],
  categoryId: string,
): Promise<BulkResult> {
  await liveCategory(tx, categoryId);
  const changes: BulkChange[] = [];
  for (const dish of await liveDishes(tx, dishIds)) {
    // The same link as the form: a link taken off earlier comes back.
    const id = dishCategoryId(dish.id, categoryId);
    const link = await tx.get("dishCategories", id);
    if (link !== undefined && isLive(link)) continue;
    if (link === undefined) {
      await tx.create("dishCategories", id, { dishId: dish.id, categoryId });
    } else {
      await tx.update("dishCategories", id, { deletedAt: null });
    }
    changes.push({
      table: "dishCategories",
      id,
      dishId: dish.id,
      before: { deleted: true },
      after: { deleted: false },
    });
  }
  return result(changes);
}

/** Takes a category off the dishes that have it. */
export async function removeCategory(
  tx: WriteContext,
  dishIds: readonly string[],
  categoryId: string,
): Promise<BulkResult> {
  await liveCategory(tx, categoryId);
  const changes: BulkChange[] = [];
  for (const dish of await liveDishes(tx, dishIds)) {
    const id = dishCategoryId(dish.id, categoryId);
    const link = await tx.get("dishCategories", id);
    if (link === undefined || !isLive(link)) continue;
    await tx.remove("dishCategories", id);
    changes.push({
      table: "dishCategories",
      id,
      dishId: dish.id,
      before: { deleted: false },
      after: { deleted: true },
    });
  }
  return result(changes);
}

/** Gives the dishes this course; the ones that have it are left alone. */
export async function setCourse(
  tx: WriteContext,
  dishIds: readonly string[],
  course: Course,
): Promise<BulkResult> {
  const changes: BulkChange[] = [];
  for (const dish of await liveDishes(tx, dishIds)) {
    if (dish.course === course) continue;
    await tx.update("dishes", dish.id, { course });
    changes.push({
      table: "dishes",
      id: dish.id,
      dishId: dish.id,
      before: { course: dish.course },
      after: { course },
    });
  }
  return result(changes);
}

/**
 * The rows of the meals from `today` on that show a dish, those of the
 * dishes merged into it included (ticket #275): what its deletion takes out.
 */
export async function upcomingMealsOf(
  tx: WriteContext,
  dishId: string,
  today: CivilDate,
): Promise<MealDish[]> {
  const dishes = await tx.all("dishes");
  const shownDish = shownDishOf(dishes);
  const rows: MealDish[] = [];
  for (const { id } of dishes) {
    if (shownDish(id) !== dishId) continue;
    rows.push(...(await tx.where("mealDishes", "dishId", id)));
  }
  return rows.filter((row) => isUpcoming(row, today));
}

/**
 * Deletes a dish and takes it out of the meals from `today` on; past meals
 * keep it. The one rule of a deletion, for the form and for the table.
 * Returns what it changed; nothing for a dish already deleted.
 *
 * A dish that came back from a merge is deleted, not merged: its past meals
 * keep its own name.
 */
export async function removeDish(
  tx: WriteContext,
  dishId: string,
  today: CivilDate,
): Promise<BulkChange[]> {
  const dish = await tx.get("dishes", dishId);
  if (dish !== undefined && isLive(dish)) {
    await tx.update("dishes", dishId, { mergedInto: null });
  }
  if (!(await tx.remove("dishes", dishId))) return [];
  const changes: BulkChange[] = [
    {
      table: "dishes",
      id: dishId,
      dishId,
      before: { deleted: false },
      after: { deleted: true },
    },
  ];
  for (const mealDish of await upcomingMealsOf(tx, dishId, today)) {
    await tx.remove("mealDishes", mealDish.id);
    changes.push({
      table: "mealDishes",
      id: mealDish.id,
      dishId,
      before: { deleted: false },
      after: { deleted: true },
    });
  }
  return changes;
}

/** Deletes the dishes, each as `removeDish`. */
export async function removeDishes(
  tx: WriteContext,
  dishIds: readonly string[],
  today: CivilDate,
): Promise<BulkResult> {
  const changes: BulkChange[] = [];
  for (const dish of await liveDishes(tx, dishIds)) {
    changes.push(...(await removeDish(tx, dish.id, today)));
  }
  return result(changes);
}

/**
 * Puts back what a bulk action changed, in one gesture. A value changed
 * since, here or on the other device, stays as it is: only the values still
 * as the action left them go back. Nothing is written on a dish, or a link
 * to a category, deleted since by someone else: that would bring it back as
 * a conflict. The meals a deletion took a dish out of come back only with
 * the dish, when this undo brings it back: a dish someone else brought back
 * meanwhile keeps the meals they chose.
 *
 * Values alone cannot tell a row left as the action made it from one
 * changed since and changed back (a link taken off by the form, then put
 * again): such a row is undone too.
 */
export async function undoBulk(
  tx: WriteContext,
  changes: readonly BulkChange[],
): Promise<void> {
  // The dishes first: a dish brought back takes its meals with it.
  const ordered = [
    ...changes.filter((change) => change.table === "dishes"),
    ...changes.filter((change) => change.table !== "dishes"),
  ];
  const restored = new Set<string>();
  for (const { table, id, dishId, before, after } of ordered) {
    const row = await tx.get(table, id);
    if (row === undefined) continue;

    if (after.deleted !== undefined && before.deleted !== undefined) {
      const deleted = !isLive(row);
      if (deleted !== after.deleted) continue;
      if (table === "mealDishes" && !before.deleted && !restored.has(dishId)) {
        continue;
      }
      if (table !== "dishes" && !(await dishIsLive(tx, dishId))) continue;
      if (
        "categoryId" in row &&
        !(await isLiveRow(tx, "categories", row.categoryId))
      ) {
        continue;
      }
      if (before.deleted) await tx.remove(table, id);
      else await tx.update(table, id, { deletedAt: null });
      if (table === "dishes" && !before.deleted) restored.add(id);
    }

    if (
      table === "dishes" &&
      after.course !== undefined &&
      before.course !== undefined &&
      "course" in row &&
      row.course === after.course &&
      isLive(row)
    ) {
      await tx.update("dishes", id, { course: before.course });
    }
  }
}

async function isLiveRow(
  tx: WriteContext,
  table: "categories",
  id: string,
): Promise<boolean> {
  const row = await tx.get(table, id);
  return row !== undefined && isLive(row);
}

async function dishIsLive(tx: WriteContext, dishId: string) {
  const dish = await tx.get("dishes", dishId);
  return dish !== undefined && isLive(dish);
}
