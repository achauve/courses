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
import { EVERY_INITIAL_CATEGORY } from "@/lib/model/initial-data";
import type { Category, CategoryColor, Rows } from "@/lib/model/schema";
import { dexieStores, type TableName } from "@/lib/model/tables";

import { REREAD, type MetaEntry } from "./meta";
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
  // Version 6: the link of a dish to its recipe (no index). The previous
  // version dropped it from what the server sent: its dishes get it as none,
  // and so do its creations still queued, then the next sync reads every row
  // again to find the links it missed. Until then a dish shows no link, and
  // saving it unchanged sends none: nothing is erased on the server.
  db.version(6)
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
      // Only a device that has read the server has something to read again.
      const meta = transaction.table<MetaEntry>(META_STORE);
      if ((await meta.get("cursor")) !== undefined) {
        await meta.put({ key: REREAD, value: 0 });
      }
    });
  return db;
}
