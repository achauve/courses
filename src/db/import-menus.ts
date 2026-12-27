/**
 * Import of past menus kept outside the application (ticket #70): a file of
 * meals, each a date, a slot and its entries in order, written to Postgres as
 * dishes, dishes of meals and free texts; and, optionally (ticket #77), a
 * list of dishes to have in the catalogue, with the categories of the
 * starting set they belong to. Devices then receive them with an ordinary
 * pull. See docs/data-model.md, « Import de menus ».
 *
 * Rules:
 * - only past meals;
 * - a dish of the file is the dish this import created before (same
 *   deterministic id, even renamed) while it lives, else a live dish of the
 *   same name (`normalizeLabel`), else a new dish without ingredient, created
 *   if a meal uses it or the list names it;
 * - a meal that holds, in the database, an entry this import would not
 *   write, even taken out since, is left as it is, and reported;
 * - likewise a dish that has, in the database, a link to a category this
 *   import would not write for it, even taken out since: the household
 *   classified it; a deleted dish, or a deleted category, gets no link;
 * - a row this import would write is never written twice: an imported row
 *   deleted or changed since stays as it is;
 * - all or nothing: the file and every row are checked before the first
 *   write, and everything is written in one transaction.
 */
import type { ClientBase } from "pg";
import { z } from "zod";

import { toCivilDate, type CivilDate } from "@/lib/model/dates";
import {
  deterministicId,
  dishCategoryId,
  mealDishId,
  type MealSlot,
} from "@/lib/model/ids";
import { INITIAL_CATEGORIES } from "@/lib/model/initial-data";
import { normalizeLabel } from "@/lib/model/labels";
import { shownDishOf } from "@/lib/model/merged-dishes";
import {
  civilDateSchema,
  labelSchema,
  mealSlotSchema,
  newRowDefaults,
  ROW_SCHEMAS,
  type Rows,
} from "@/lib/model/schema";
import {
  TABLES,
  toSqlName,
  allColumns,
  serverOnlyColumns,
} from "@/lib/model/tables";
import { SYNC_LOCK } from "@/server/sync/push";

/** First part of the identifiers this import derives. */
export const IMPORT_SOURCE = "import-menus";

export const importedDishId = (name: string) =>
  deterministicId(IMPORT_SOURCE, "dish", normalizeLabel(name));

export const importedNoteId = (date: string, slot: MealSlot, index: number) =>
  deterministicId(IMPORT_SOURCE, "meal-note", date, slot, String(index));

// No control character: Postgres refuses some of them, a screen shows none.
const importedLabelSchema = labelSchema.refine(
  (label) => !/[\u0000-\u001f\u007f]/.test(label),
  "A label cannot hold a control character",
);

// Only these fields are read; the rest of the file (traces of the
// extraction) is ignored.
const entrySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("dish"), name: importedLabelSchema }),
  z.object({ kind: z.literal("note"), label: importedLabelSchema }),
]);

const mealSchema = z.object({
  date: civilDateSchema,
  slot: mealSlotSchema,
  entries: z.array(entrySchema),
});

/** Keys of the categories a listed dish can belong to: the starting set. */
const CATEGORY_KEYS = INITIAL_CATEGORIES.map((category) => category.key);

const listedDishSchema = z.object({
  name: importedLabelSchema,
  categories: z.array(
    z.string().refine((key) => CATEGORY_KEYS.includes(key), {
      message: `Unknown category: one of ${CATEGORY_KEYS.join(", ")}`,
    }),
  ),
});

export const menusFileSchema = z
  .object({
    meals: z.array(mealSchema),
    dishes: z.array(listedDishSchema).optional(),
  })
  .superRefine(({ meals, dishes = [] }, context) => {
    const listed = new Set<string>();
    dishes.forEach((dish, index) => {
      const key = normalizeLabel(dish.name);
      if (listed.has(key)) {
        context.addIssue({
          code: "custom",
          path: ["dishes", index],
          message: `The dish ${JSON.stringify(dish.name)} is listed twice`,
        });
      }
      listed.add(key);
      if (new Set(dish.categories).size !== dish.categories.length) {
        context.addIssue({
          code: "custom",
          path: ["dishes", index, "categories"],
          message: `The dish ${JSON.stringify(dish.name)} has the same category twice`,
        });
      }
    });
    const seen = new Set<string>();
    meals.forEach((meal, index) => {
      const key = `${meal.date} ${meal.slot}`;
      if (seen.has(key)) {
        context.addIssue({
          code: "custom",
          path: ["meals", index],
          message: `The meal ${key} appears twice`,
        });
      }
      seen.add(key);
      // A dish twice in a meal would be the same row (`mealDishId`).
      const dishes = meal.entries.flatMap((entry) =>
        entry.kind === "dish" ? [normalizeLabel(entry.name)] : [],
      );
      if (new Set(dishes).size !== dishes.length) {
        context.addIssue({
          code: "custom",
          path: ["meals", index, "entries"],
          message: `The meal ${key} has the same dish twice`,
        });
      }
    });
  });

export type MenusFile = z.infer<typeof menusFileSchema>;

/** A file that cannot be imported: nothing was written. */
export class InvalidMenusFileError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid menus file:\n${issues.join("\n")}`);
    this.name = "InvalidMenusFileError";
  }
}

export interface ImportReport {
  /** Meals of the file with at least one entry. */
  meals: number;
  /** Dishes created because a meal of the file uses them. */
  dishesCreated: number;
  /**
   * Dishes of the meals, or of the list, that already existed: same name,
   * or imported before.
   */
  dishesReused: number;
  /** Dishes created because the list names them, without any meal. */
  listedDishesCreated: number;
  mealDishesInserted: number;
  mealNotesInserted: number;
  /** Entries already in the database, even deleted since: never written again. */
  entriesAlreadyThere: number;
  /** Meals the application has written in, left as they are. */
  skippedMeals: { date: string; slot: MealSlot }[];
  categoryLinksInserted: number;
  /** Links already in the database, even taken out since: never written again. */
  categoryLinksAlreadyThere: number;
  /** Dishes of the list classified in the application, left as they are. */
  classifiedDishes: string[];
  /** Dishes of the list deleted in the application: no link, not recreated. */
  deletedDishes: string[];
  /** Categories of the starting set deleted in the application: no link. */
  deletedCategories: string[];
}

/** An entry of a meal, with its rank in the meal of the file. */
type Entry = { rank: number } & (
  | { table: "mealDishes"; row: Rows["mealDishes"] }
  | { table: "mealNotes"; row: Rows["mealNotes"] }
);

interface Plan {
  report: ImportReport;
  dishes: Rows["dishes"][];
  dishCategories: Rows["dishCategories"][];
  /** By meal, in the order of the file: the rank is the order on screen. */
  meals: { entries: Entry[] }[];
}

/**
 * Reads a file of menus. Only past meals: a meal from `today` on would feed
 * the shopping list.
 */
export function parseMenusFile(input: unknown, today: CivilDate): MenusFile {
  const parsed = menusFileSchema.safeParse(input);
  if (!parsed.success) {
    throw new InvalidMenusFileError(
      parsed.error.issues.map(
        (issue) => `${issue.path.join(".")}: ${issue.message}`,
      ),
    );
  }
  const future = parsed.data.meals.flatMap((meal, index) =>
    meal.date >= today
      ? [`meals.${index}: ${meal.date} is not past (today is ${today})`]
      : [],
  );
  if (future.length > 0) throw new InvalidMenusFileError(future);
  return parsed.data;
}

type Db = Pick<ClientBase, "query">;

interface ExistingDish {
  id: string;
  name: string;
  deleted: boolean;
  copy: boolean;
  /** As `Dish`: what `shownDishOf` reads (ticket #275). */
  deletedAt: string | null;
  mergedInto: string | null;
}

interface ExistingLink {
  id: string;
  dishId: string;
}

interface ExistingCategory {
  id: string;
  deleted: boolean;
}

interface ExistingEntry {
  id: string;
  date: string;
  slot: MealSlot;
  /** Null for a free text. */
  dishId: string | null;
  deleted: boolean;
}

async function readExisting(db: Db, file: MenusFile, candidates: string[]) {
  const { rows: dishes } = await db.query<ExistingDish>(
    `select id, name, deleted_at is not null as deleted,
            conflict_of is not null as copy,
            deleted_at::text as "deletedAt", merged_into as "mergedInto"
     from ${TABLES.dishes.sqlName}
     order by created_at, id`,
  );
  // Every link, copies and deleted ones included: a link the household
  // took out is still a choice it made.
  const { rows: links } = await db.query<ExistingLink>(
    `select id, dish_id as "dishId" from ${TABLES.dishCategories.sqlName}`,
  );
  const { rows: categories } = await db.query<ExistingCategory>(
    `select id, deleted_at is not null as deleted
     from ${TABLES.categories.sqlName}`,
  );
  const dates = [...new Set(file.meals.map((meal) => meal.date))];
  const entries: ExistingEntry[] = [];
  for (const table of ["mealDishes", "mealNotes"] as const) {
    const { rows } = await db.query<ExistingEntry>(
      `select id, to_char(date, 'YYYY-MM-DD') as date, slot,
              to_jsonb(entry) ->> 'dish_id' as "dishId",
              deleted_at is not null as deleted
       from ${TABLES[table].sqlName} as entry
       where date = any($1::date[]) or id = any($2::uuid[])`,
      [dates, candidates],
    );
    entries.push(...rows);
  }
  return { dishes, links, categories, entries };
}

/** What the import would write, and its report. Reads only. */
async function plan(db: Db, file: MenusFile): Promise<Plan> {
  // The dish of each name: imported before, else a live dish of that name.
  // The spelling of the first meal that uses it, else that of the list.
  const names = new Map<string, string>();
  for (const meal of file.meals) {
    for (const entry of meal.entries) {
      if (entry.kind !== "dish") continue;
      const key = normalizeLabel(entry.name);
      if (!names.has(key)) names.set(key, entry.name);
    }
  }
  const listed = file.dishes ?? [];
  for (const dish of listed) {
    const key = normalizeLabel(dish.name);
    if (!names.has(key)) names.set(key, dish.name);
  }
  const candidates: string[] = [];
  for (const meal of file.meals) {
    meal.entries.forEach((entry, index) => {
      if (entry.kind === "note") {
        candidates.push(importedNoteId(meal.date, meal.slot, index));
      }
    });
  }
  const existing = await readExisting(db, file, candidates);
  const dishById = new Map(existing.dishes.map((dish) => [dish.id, dish]));
  const liveByName = new Map<string, string>();
  for (const dish of existing.dishes) {
    if (dish.deleted || dish.copy) continue;
    const key = normalizeLabel(dish.name);
    // The oldest first: the dish the household has had the longest.
    if (!liveByName.has(key)) liveByName.set(key, dish.id);
  }
  const shownDish = shownDishOf(existing.dishes);
  const dishOf = new Map<string, { id: string; exists: boolean }>();
  for (const key of names.keys()) {
    const imported = importedDishId(key);
    const before = dishById.get(imported);
    // The dish imported before, even renamed; once deleted, a live dish of
    // that name takes over; else the deleted one, which nothing brings back.
    // Merged into another dish, it is that one.
    const shown = shownDish(imported);
    const id =
      before !== undefined && dishById.get(shown)?.deleted === false
        ? shown
        : (liveByName.get(key) ?? shown);
    dishOf.set(key, { id, exists: dishById.has(id) });
  }

  // A row of a dish merged into another counts as one of that dish: the meal
  // shows it already.
  for (const entry of existing.entries) {
    if (entry.dishId === null) continue;
    const dishId = shownDish(entry.dishId);
    if (dishId === entry.dishId) continue;
    entry.id = mealDishId(entry.date, entry.slot, dishId);
  }
  const entryIds = new Set(existing.entries.map((entry) => entry.id));
  // Every entry of a meal, taken out since or not.
  const inMeal = new Map<string, string[]>();
  for (const entry of existing.entries) {
    const key = `${entry.date} ${entry.slot}`;
    inMeal.set(key, [...(inMeal.get(key) ?? []), entry.id]);
  }

  const report: ImportReport = {
    meals: 0,
    dishesCreated: 0,
    dishesReused: 0,
    listedDishesCreated: 0,
    mealDishesInserted: 0,
    mealNotesInserted: 0,
    entriesAlreadyThere: 0,
    skippedMeals: [],
    categoryLinksInserted: 0,
    categoryLinksAlreadyThere: 0,
    classifiedDishes: [],
    deletedDishes: [],
    deletedCategories: [],
  };
  const usedDishes = new Set<string>();
  const meals: Plan["meals"] = [];
  for (const { date, slot, entries } of file.meals) {
    if (entries.length === 0) continue;
    report.meals += 1;
    let planned: Entry[] = entries.map((entry, index) => {
      if (entry.kind === "dish") {
        const dishId = dishOf.get(normalizeLabel(entry.name))!.id;
        return {
          rank: index,
          table: "mealDishes",
          row: {
            ...newRowDefaults(),
            id: mealDishId(date, slot, dishId),
            date,
            slot,
            dishId,
          },
        };
      }
      return {
        rank: index,
        table: "mealNotes",
        row: {
          ...newRowDefaults(),
          id: importedNoteId(date, slot, index),
          date,
          slot,
          label: entry.label,
        },
      };
    });
    // Two names of the meal can be one dish (an imported dish renamed with
    // the other name): it is in the meal once, at its first place.
    const seen = new Set<string>();
    planned = planned.filter(
      ({ row }) => !seen.has(row.id) && seen.add(row.id),
    );
    // Written in the application: an entry this import would not write,
    // even taken out since (the household emptied the meal).
    const ours = new Set(planned.map(({ row }) => row.id));
    const there = inMeal.get(`${date} ${slot}`) ?? [];
    if (there.some((id) => !ours.has(id))) {
      report.skippedMeals.push({ date, slot });
      continue;
    }
    for (const entry of planned) {
      if (entry.table === "mealDishes") usedDishes.add(entry.row.dishId);
    }
    meals.push({
      entries: planned.filter(({ row }) => {
        if (!entryIds.has(row.id)) return true;
        report.entriesAlreadyThere += 1;
        return false;
      }),
    });
  }

  const listedKeys = new Set(listed.map((dish) => normalizeLabel(dish.name)));
  const dishes: Rows["dishes"][] = [];
  // Two names can be one dish: counted once.
  const counted = new Set<string>();
  for (const [key, name] of names) {
    const dish = dishOf.get(key)!;
    const used = usedDishes.has(dish.id);
    if (!used && !listedKeys.has(key)) continue;
    if (counted.has(dish.id)) continue;
    counted.add(dish.id);
    if (dish.exists) {
      // Listed only, and deleted in the application: reported below.
      if (used || dishById.get(dish.id)?.deleted !== true) {
        report.dishesReused += 1;
      }
      continue;
    }
    if (used) report.dishesCreated += 1;
    else report.listedDishesCreated += 1;
    dishes.push({
      ...newRowDefaults(),
      id: dish.id,
      name,
      recipeUrl: null,
      course: "main",
      defaultStoreId: null,
      mergedInto: null,
    });
  }

  // The categories of the listed dishes.
  const categoryById = new Map(
    existing.categories.map((category) => [category.id, category]),
  );
  const categoryOf = new Map(
    INITIAL_CATEGORIES.map((category) => [category.key, category.id]),
  );
  const linkIds = new Set(existing.links.map((link) => link.id));
  const linksOf = new Map<string, string[]>();
  for (const link of existing.links) {
    linksOf.set(link.dishId, [...(linksOf.get(link.dishId) ?? []), link.id]);
  }
  // By dish: two names of the list can be one dish (an imported dish
  // renamed with the other name); it gets the categories of both, under the
  // first name.
  const listedDishes = new Map<
    string,
    { name: string; categories: string[] }
  >();
  for (const { name, categories } of listed) {
    const dishId = dishOf.get(normalizeLabel(name))!.id;
    const known = listedDishes.get(dishId);
    if (known === undefined) {
      listedDishes.set(dishId, { name, categories: [...categories] });
    } else {
      known.categories.push(
        ...categories.filter((key) => !known.categories.includes(key)),
      );
    }
  }
  const deletedCategories = new Set<string>();
  const dishCategories: Rows["dishCategories"][] = [];
  for (const [dishId, { name, categories }] of listedDishes) {
    if (dishById.get(dishId)?.deleted === true) {
      report.deletedDishes.push(name);
      continue;
    }
    if (categories.length === 0) continue;
    const planned = categories.map((key) => {
      const categoryId = categoryOf.get(key)!;
      return { key, categoryId, id: dishCategoryId(dishId, categoryId) };
    });
    // Classified in the application: a link this import would not write,
    // even taken out since.
    const ours = new Set(planned.map((link) => link.id));
    if ((linksOf.get(dishId) ?? []).some((id) => !ours.has(id))) {
      report.classifiedDishes.push(name);
      continue;
    }
    for (const { key, categoryId, id } of planned) {
      if (categoryById.get(categoryId)?.deleted !== false) {
        // Deleted in the application: nothing brings it back.
        deletedCategories.add(key);
        continue;
      }
      if (linkIds.has(id)) {
        report.categoryLinksAlreadyThere += 1;
        continue;
      }
      report.categoryLinksInserted += 1;
      dishCategories.push({ ...newRowDefaults(), id, dishId, categoryId });
    }
  }
  report.deletedCategories = CATEGORY_KEYS.filter((key) =>
    deletedCategories.has(key),
  );
  for (const { entries } of meals) {
    for (const { table } of entries) {
      if (table === "mealDishes") report.mealDishesInserted += 1;
      else report.mealNotesInserted += 1;
    }
  }
  return { report, dishes, dishCategories, meals };
}

/** Every row as the model wants it, before anything is written. */
function validate(planned: Plan): void {
  const issues: string[] = [];
  const check = (table: keyof typeof ROW_SCHEMAS, row: unknown) => {
    const result = ROW_SCHEMAS[table].safeParse(row);
    if (!result.success) {
      issues.push(
        ...result.error.issues.map(
          (issue) => `${table}.${issue.path.join(".")}: ${issue.message}`,
        ),
      );
    }
  };
  for (const dish of planned.dishes) check("dishes", dish);
  for (const link of planned.dishCategories) check("dishCategories", link);
  for (const { entries } of planned.meals) {
    for (const { table, row } of entries) check(table, row);
  }
  if (issues.length > 0) throw new InvalidMenusFileError(issues);
}

/**
 * Inserts a row, its creation time `rank` milliseconds after the start of
 * the transaction: the entries of a meal are shown in that order.
 */
async function insert(
  db: Db,
  table: "dishes" | "dishCategories" | "mealDishes" | "mealNotes",
  row: Record<string, unknown>,
  rank: number,
): Promise<void> {
  // The columns only the server writes take their default (ticket #158).
  const serverOnly = serverOnlyColumns(table);
  const columns = Object.keys(allColumns(table)).filter(
    (column) => !serverOnly.includes(column),
  );
  await db.query(
    `insert into ${TABLES[table].sqlName}
       (${columns.map(toSqlName).join(", ")}, created_at)
     values (${columns.map((_, index) => `$${index + 1}`).join(", ")},
       now() + $${columns.length + 1} * interval '1 millisecond')`,
    [...columns.map((column) => row[column]), rank],
  );
}

/**
 * Imports the menus of a file. With `dryRun`, reads only: the same report,
 * nothing written.
 */
export async function importMenus(
  db: Db,
  input: unknown,
  {
    dryRun = false,
    today = toCivilDate(new Date()),
  }: { dryRun?: boolean; today?: CivilDate } = {},
): Promise<ImportReport> {
  const file = parseMenusFile(input, today);
  await db.query(
    dryRun ? "begin isolation level repeatable read read only" : "begin",
  );
  try {
    if (!dryRun) {
      // Like a push: versions are then handed out in commit order, and a
      // device whose cursor passes them has received every row below.
      await db.query("select pg_advisory_xact_lock($1)", [SYNC_LOCK]);
    }
    const planned = await plan(db, file);
    validate(planned);
    if (!dryRun) {
      for (const dish of planned.dishes) await insert(db, "dishes", dish, 0);
      for (const link of planned.dishCategories) {
        await insert(db, "dishCategories", link, 0);
      }
      for (const { entries } of planned.meals) {
        for (const { table, row, rank } of entries) {
          await insert(db, table, row, rank);
        }
      }
    }
    await db.query(dryRun ? "rollback" : "commit");
    return planned.report;
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}
