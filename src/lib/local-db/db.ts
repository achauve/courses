/**
 * Local database of the device (IndexedDB through Dexie). The interface reads
 * and writes here only, through the hooks and the store of this folder
 * (see docs/data-model.md); the sync engine (#18) empties the queue of
 * mutations.
 *
 * Browser only: import it from client components.
 */
import Dexie, { type DexieOptions, type EntityTable } from "dexie";

import { pickCategoryColor } from "@/lib/model/categories";
import { DEFAULT_COURSE } from "@/lib/model/courses";
import { EVERY_INITIAL_CATEGORY } from "@/lib/model/initial-data";
import type { Category, CategoryColor, Rows } from "@/lib/model/schema";
import { dexieStores, type TableName } from "@/lib/model/tables";

import { REREAD_FROM, type MetaEntry } from "./meta";
import type { Mutation } from "./mutations";

export const LOCAL_DB_NAME = "courses";

/**
 * Tables of the first schema (version 1). Every table of the catalogue is
 * either here or added by a later version below.
 */
export const FIRST_TABLES = [
  "categories",
  "dishes",
  "stores",
  "dishCategories",
  "dishIngredients",
  "mealDishes",
  "shoppingItems",
] as const satisfies readonly TableName[];

/** Store of the queue of pending mutations. */
export const MUTATIONS_STORE = "mutations";

/** Store of what the device remembers about synchronisation. */
export const META_STORE = "meta";

export type LocalDb = Dexie & {
  [Table in TableName]: EntityTable<Rows[Table], "id">;
} & {
  mutations: EntityTable<Mutation, "seq">;
  meta: EntityTable<MetaEntry, "key">;
};

export function createLocalDb(
  name = LOCAL_DB_NAME,
  options?: DexieOptions,
): LocalDb {
  const db = new Dexie(name, options) as LocalDb;
  // Version 1: one store per synchronised table of the time, generated from
  // the catalogue. A table added since gets its own version: declaring it in
  // an older one would leave existing databases without it.
  const stores = dexieStores();
  const tablesOf = (tables: readonly TableName[], suffix = "") =>
    Object.fromEntries(
      tables.map((table) => [table, `${stores[table]}${suffix}`]),
    );
  db.version(1).stores(tablesOf(FIRST_TABLES));
  // Version 2: the queue of pending mutations. `seq` is assigned by IndexedDB
  // in increasing order: it is the order in which mutations must be sent.
  db.version(2).stores({
    [MUTATIONS_STORE]: "++seq, &id, rowId, batchId",
  });
  // Version 3, for the sync engine: what the device remembers between two
  // syncs (its identifier, its cursor), and an index on the conflict mention.
  // Rows without a mention have no entry in that index: counting the
  // conflicts to sort does not read the tables.
  db.version(3)
    .stores({
      ...tablesOf(FIRST_TABLES, ", conflictKind"),
      [META_STORE]: "key",
    })
    .upgrade((transaction) =>
      // Mutations queued before the engine existed: the device had received
      // nothing else than the rows themselves.
      transaction
        .table<Mutation>(MUTATIONS_STORE)
        .toCollection()
        .modify((mutation) => {
          mutation.knownVersion ??= mutation.baseVersion;
        }),
    );
  // Version 4: the hue and pictogram of a category (no index). The rows of
  // the previous schema get them here, and so do the creations still queued:
  // the server refuses a category without a hue.
  db.version(4)
    .stores({})
    .upgrade(async (transaction) => {
      // Every category of the starting set of the time, Normal and Long
      // included: they were all initial when this version came out.
      const initial = new Map(
        EVERY_INITIAL_CATEGORY.map((category) => [category.id, category]),
      );
      const categories = transaction.table<Category>("categories");
      const styled = new Map<string, Pick<Category, "color" | "icon">>();
      const used: CategoryColor[] = [];
      // Initial categories first, so that the others take the hues left free.
      const rows = (await categories.toArray()).sort(
        (a, b) => Number(initial.has(b.id)) - Number(initial.has(a.id)),
      );
      for (const row of rows) {
        const style =
          row.color !== undefined
            ? { color: row.color, icon: row.icon ?? null }
            : {
                color: initial.get(row.id)?.color ?? pickCategoryColor(used),
                icon: initial.get(row.id)?.icon ?? null,
              };
        styled.set(row.id, style);
        if (row.deletedAt === null) used.push(style.color);
      }
      await categories.toCollection().modify((row) => {
        Object.assign(row, styled.get(row.id));
      });
      await transaction
        .table<Mutation>(MUTATIONS_STORE)
        .where("rowId")
        .anyOf([...styled.keys()])
        .modify((mutation) => {
          if (mutation.table !== "categories" || mutation.type !== "create") {
            return;
          }
          mutation.fields = {
            ...styled.get(mutation.rowId),
            ...mutation.fields,
          };
        });
    });
  // Version 5: free text entries of the meals ("Restaurant"), with the index
  // on the conflict mention every table has.
  db.version(5).stores(tablesOf(["mealNotes"], ", conflictKind"));
  // Version 6: the state of a planned dish without ingredient in the
  // shopping list (ticket #91). The previous version left the rows of this
  // table out of its pulls, and its cursor went past them: the next pulls
  // read everything again from the beginning, to receive them. Nothing is
  // lost: every row comes back at its version, and the pending mutations
  // are replayed. A device that never pulled has nothing to read again.
  db.version(6)
    .stores(tablesOf(["shoppingDishes"], ", conflictKind"))
    .upgrade(async (transaction) => {
      const meta = transaction.table<MetaEntry, string>(META_STORE);
      if ((await meta.get("cursor")) !== undefined) {
        await meta.put({ key: REREAD_FROM, value: 0 });
      }
    });
  // Version 7: the link of a dish to its recipe (ticket #92, no index). The
  // previous version dropped it from what the server sent: its dishes get it
  // as none, and so do its creations still queued, then the next pulls read
  // everything again from the beginning (as for version 6) to find the links
  // it missed. Until then a dish shows no link, and saving it unchanged sends
  // none: nothing is erased on the server.
  db.version(7)
    .stores({})
    .upgrade(async (transaction) => {
      await transaction
        .table<Rows["dishes"]>("dishes")
        .toCollection()
        .modify((row) => {
          row.recipeUrl ??= null;
        });
      await transaction
        .table<Mutation>(MUTATIONS_STORE)
        .toCollection()
        .modify((mutation) => {
          if (mutation.table === "dishes" && mutation.type === "create") {
            mutation.fields = { recipeUrl: null, ...mutation.fields };
          }
        });
      const meta = transaction.table<MetaEntry, string>(META_STORE);
      if ((await meta.get("cursor")) !== undefined) {
        await meta.put({ key: REREAD_FROM, value: 0 });
      }
    });
  // Version 8: the course of a dish (ticket #93, no index). The same as
  // version 7: the dishes and the creations of before are mains until the
  // reading of the server again gives them the course they have there.
  // Saving a dish unchanged sends no course: none is reset on the server.
  db.version(8)
    .stores({})
    .upgrade(async (transaction) => {
      await transaction
        .table<Rows["dishes"]>("dishes")
        .toCollection()
        .modify((row) => {
          row.course ??= DEFAULT_COURSE;
        });
      await transaction
        .table<Mutation>(MUTATIONS_STORE)
        .toCollection()
        .modify((mutation) => {
          if (mutation.table === "dishes" && mutation.type === "create") {
            mutation.fields = { course: DEFAULT_COURSE, ...mutation.fields };
          }
        });
      const meta = transaction.table<MetaEntry, string>(META_STORE);
      if ((await meta.get("cursor")) !== undefined) {
        await meta.put({ key: REREAD_FROM, value: 0 });
      }
    });
  // Version 9: the default store of the household (ticket #101), in a table
  // of its own, and the lines of dishes without ingredient put in a store by
  // hand. The previous version left the settings out of its pulls and the
  // mark out of its rows: its lines and its creations still queued get it as
  // not set (a line it moved has its store, which keeps it there), then the
  // next pulls read everything again from the beginning (as for version 6).
  db.version(9)
    .stores(tablesOf(["householdSettings"], ", conflictKind"))
    .upgrade(async (transaction) => {
      await transaction
        .table<Rows["shoppingDishes"]>("shoppingDishes")
        .toCollection()
        .modify((row) => {
          row.storeOverridden ??= false;
        });
      await transaction
        .table<Mutation>(MUTATIONS_STORE)
        .toCollection()
        .modify((mutation) => {
          if (
            mutation.table === "shoppingDishes" &&
            mutation.type === "create"
          ) {
            mutation.fields = { storeOverridden: false, ...mutation.fields };
          }
        });
      const meta = transaction.table<MetaEntry, string>(META_STORE);
      if ((await meta.get("cursor")) !== undefined) {
        await meta.put({ key: REREAD_FROM, value: 0 });
      }
    });
  // Version 10: the usual store of a dish without ingredient (ticket #124,
  // no index). The same as version 7: the dishes and the creations of before
  // have none until the reading of the server again gives them theirs.
  // Saving a dish unchanged sends no store: none is reset on the server.
  db.version(10)
    .stores({})
    .upgrade(async (transaction) => {
      await transaction
        .table<Rows["dishes"]>("dishes")
        .toCollection()
        .modify((row) => {
          row.defaultStoreId ??= null;
        });
      await transaction
        .table<Mutation>(MUTATIONS_STORE)
        .toCollection()
        .modify((mutation) => {
          if (mutation.table === "dishes" && mutation.type === "create") {
            mutation.fields = { defaultStoreId: null, ...mutation.fields };
          }
        });
      const meta = transaction.table<MetaEntry, string>(META_STORE);
      if ((await meta.get("cursor")) !== undefined) {
        await meta.put({ key: REREAD_FROM, value: 0 });
      }
    });
  // Ticket #127: the length of the planned period, in the settings. The row
  // of before, and a creation of it still queued, have none (7) until the
  // reading of the server again gives them the household's.
  db.version(11)
    .stores({})
    .upgrade(async (transaction) => {
      await transaction
        .table<Rows["householdSettings"]>("householdSettings")
        .toCollection()
        .modify((row) => {
          row.planLength ??= null;
          row.planLengthChosenAt ??= null;
        });
      await transaction
        .table<Mutation>(MUTATIONS_STORE)
        .toCollection()
        .modify((mutation) => {
          if (
            mutation.table === "householdSettings" &&
            mutation.type === "create"
          ) {
            mutation.fields = {
              planLength: null,
              planLengthChosenAt: null,
              ...mutation.fields,
            };
          }
        });
      const meta = transaction.table<MetaEntry, string>(META_STORE);
      if ((await meta.get("cursor")) !== undefined) {
        await meta.put({ key: REREAD_FROM, value: 0 });
      }
    });
  // Version 12, ticket #138: the place of each label in a store and the
  // order of each store (two tables), and « pas urgent » on the states of
  // the list. The rows and the creations still queued of before have no mark
  // (null), which says nothing of a mark set on another device. The previous
  // version left the rows of the new tables out of its pulls: the next pulls
  // read everything again from the beginning, as for version 6.
  db.version(12)
    .stores(tablesOf(["shoppingPlaces", "shoppingOrders"], ", conflictKind"))
    .upgrade(async (transaction) => {
      for (const table of ["shoppingItems", "shoppingDishes"] as const) {
        await transaction
          .table<Rows[typeof table]>(table)
          .toCollection()
          .modify((row) => {
            row.notUrgent ??= null;
            row.notUrgentAt ??= null;
          });
      }
      await transaction
        .table<Mutation>(MUTATIONS_STORE)
        .toCollection()
        .modify((mutation) => {
          if (
            (mutation.table === "shoppingItems" ||
              mutation.table === "shoppingDishes") &&
            mutation.type === "create"
          ) {
            mutation.fields = {
              notUrgent: null,
              notUrgentAt: null,
              ...mutation.fields,
            };
          }
        });
      const meta = transaction.table<MetaEntry, string>(META_STORE);
      if ((await meta.get("cursor")) !== undefined) {
        await meta.put({ key: REREAD_FROM, value: 0 });
      }
    });
  // Version 13, ticket #158: the order of creation on the server
  // (`createdVersion`) of meal dishes and shopping items. The previous
  // version left it out of the rows it received: the next pulls read
  // everything again from the beginning, as for version 6. Nothing is
  // written in the rows: a row without it reads as of before the column.
  db.version(13)
    .stores({})
    .upgrade(async (transaction) => {
      const meta = transaction.table<MetaEntry, string>(META_STORE);
      if ((await meta.get("cursor")) !== undefined) {
        await meta.put({ key: REREAD_FROM, value: 0 });
      }
    });
  // Version 14, ticket #159: an article of the menu taken out of the list,
  // on the states of the list. The rows and the creations still queued of
  // before have no mark (null), which says nothing of a mark set on another
  // device. The previous version left the mark out of the rows it received:
  // the next pulls read everything again from the beginning, as for
  // version 6.
  db.version(14)
    .stores({})
    .upgrade(async (transaction) => {
      for (const table of ["shoppingItems", "shoppingDishes"] as const) {
        await transaction
          .table<Rows[typeof table]>(table)
          .toCollection()
          .modify((row) => {
            row.removed ??= null;
            row.removedAt ??= null;
          });
      }
      await transaction
        .table<Mutation>(MUTATIONS_STORE)
        .toCollection()
        .modify((mutation) => {
          if (
            (mutation.table === "shoppingItems" ||
              mutation.table === "shoppingDishes") &&
            mutation.type === "create"
          ) {
            mutation.fields = {
              removed: null,
              removedAt: null,
              ...mutation.fields,
            };
          }
        });
      const meta = transaction.table<MetaEntry, string>(META_STORE);
      if ((await meta.get("cursor")) !== undefined) {
        await meta.put({ key: REREAD_FROM, value: 0 });
      }
    });
  // Version 15, ticket #164: the regular items, in a table of their own. The
  // previous version left its rows out of its pulls: the next pulls read
  // everything again from the beginning, as for version 6.
  db.version(15)
    .stores(tablesOf(["regularItems"], ", conflictKind"))
    .upgrade(async (transaction) => {
      const meta = transaction.table<MetaEntry, string>(META_STORE);
      if ((await meta.get("cursor")) !== undefined) {
        await meta.put({ key: REREAD_FROM, value: 0 });
      }
    });
  // Version 16, ticket #179: the notes of the meals, in a table of their own.
  // The previous version left its rows out of its pulls: the next pulls read
  // everything again from the beginning, as for version 6.
  db.version(16)
    .stores(tablesOf(["mealRemarks"], ", conflictKind"))
    .upgrade(async (transaction) => {
      const meta = transaction.table<MetaEntry, string>(META_STORE);
      if ((await meta.get("cursor")) !== undefined) {
        await meta.put({ key: REREAD_FROM, value: 0 });
      }
    });
  // Version 17, ticket #275: the dish that replaces a merged one (no index).
  // The same as version 7: the dishes and the creations of before are merged
  // into none until the reading of the server again tells which ones are.
  db.version(17)
    .stores({})
    .upgrade(async (transaction) => {
      await transaction
        .table<Rows["dishes"]>("dishes")
        .toCollection()
        .modify((row) => {
          row.mergedInto ??= null;
        });
      await transaction
        .table<Mutation>(MUTATIONS_STORE)
        .toCollection()
        .modify((mutation) => {
          if (mutation.table === "dishes" && mutation.type === "create") {
            mutation.fields = { mergedInto: null, ...mutation.fields };
          }
        });
      const meta = transaction.table<MetaEntry, string>(META_STORE);
      if ((await meta.get("cursor")) !== undefined) {
        await meta.put({ key: REREAD_FROM, value: 0 });
      }
    });
  return db;
}
