/**
 * Catalogue of the synchronised tables.
 *
 * It is the single description shared by the Postgres schema (snake_case
 * columns, checked against the migrations by the database tests), the Dexie
 * schema (generated from it) and the validation schemas (checked by the unit
 * tests). The sync engine (#18) is meant to drive its generic code from it.
 */
import { DEFAULT_COURSE } from "./courses";

export type ColumnType =
  | "uuid"
  | "text"
  | "boolean"
  | "date"
  | "timestamp"
  | "double"
  | "bigint"
  | "integer";

/**
 * What happens when two devices change the same field concurrently
 * (ADR 0001, § 6.2 and § 9).
 * - "duplicate": the incoming version is kept in a copy flagged as a conflict.
 * - "last-gesture-wins": the most recent gesture wins, without a copy.
 */
export type ConflictPolicy = "duplicate" | "last-gesture-wins";

export interface ColumnDef {
  type: ColumnType;
  nullable: boolean;
  /** Table referenced by this identifier. */
  references?: string;
  /** Indexed in the local database (Dexie). */
  indexed?: boolean;
  /** Defaults to "duplicate". */
  conflict?: ConflictPolicy;
  /**
   * For a "last-gesture-wins" column: the timestamp column that holds the
   * time of its gesture, itself for that column. The columns that name the
   * same one form a group, settled on its own (ticket #127).
   */
  gestureTime?: string;
  /**
   * Added after devices were in use: a creation sent by a device older than
   * the column leaves it out, and the column then takes `value` (the default
   * of its migration, for a column that may not be null).
   */
  addedLater?: { value: string | boolean | null };
  /**
   * A copy flagged as a conflict starts without it (null): the mark belongs
   * to the row it was set on, not to the version kept aside (ticket #138,
   * « pas urgent »). The column may be null.
   */
  leftOutOfCopy?: true;
  /**
   * The columns of a table that share this name are one value in several
   * columns (ticket #180): the day and the slot of a meal. A device sends
   * them together, and the server settles them together: changed on both
   * sides, they never mix into a value nobody chose. For the "duplicate"
   * policy.
   */
  together?: string;
}

export interface TableDef {
  /** Postgres table name. */
  sqlName: string;
  /** Business columns, without the sync columns. */
  columns: Record<string, ColumnDef>;
  /**
   * Parent row: writing in this table counts as a change of the parent when
   * detecting delete conflicts (ADR 0001, § 6.1).
   */
  ownedBy?: { table: string; column: string };
  /**
   * The state a row starts in, for columns of the "duplicate" policy: what a
   * creation made for another gesture gives them (ticket #148). Taken whole:
   * a creation that reaches an existing row with every one of them at that
   * value (or left out) says nothing of them, and a creation journalled so
   * wrote nothing of them. One of them set otherwise is a gesture.
   */
  startState?: Record<string, string | boolean | null>;
  /**
   * Columns of this table that only the server writes, besides the sync
   * columns (`SERVER_ONLY_COLUMNS`): never sent by a device, refused in a
   * mutation, left out of every insertion and modification, read by a pull.
   */
  serverColumns?: Record<string, ColumnDef>;
}

/**
 * The order of creation of a row, on the server (ticket #158): a number of
 * the version sequence drawn when it is inserted, by the default of its
 * column, and never changed after, a restoration included. It orders the
 * creations of one push, which share one `createdAt`, in the order of the
 * queue of the device. Null for a row of before the column (migration
 * `0017`), and for a row not synchronised yet.
 */
const CREATED_VERSION = {
  createdVersion: { type: "bigint", nullable: true },
} as const satisfies Record<string, ColumnDef>;

/**
 * Columns present in every synchronised table, as stored by the server.
 * `createdAt`, `updatedAt` and `serverVersion` are set by the server only: a
 * row that has never been synchronised has none of them on the device.
 */
export const SYNC_COLUMNS = {
  id: { type: "uuid", nullable: false },
  createdAt: { type: "timestamp", nullable: false },
  updatedAt: { type: "timestamp", nullable: false },
  serverVersion: { type: "bigint", nullable: false },
  deletedAt: { type: "timestamp", nullable: true },
  conflictOf: { type: "uuid", nullable: true },
  conflictKind: { type: "text", nullable: true },
  conflictBy: { type: "uuid", nullable: true },
  conflictAt: { type: "timestamp", nullable: true },
} as const satisfies Record<string, ColumnDef>;

/** Sync columns that only the server writes. */
export const SERVER_ONLY_COLUMNS = [
  "createdAt",
  "updatedAt",
  "serverVersion",
] as const;

/**
 * Tables in dependency order: a table only references tables listed before
 * it, or itself (`dishes.mergedInto`).
 */
export const TABLES = {
  categories: {
    sqlName: "categories",
    columns: {
      label: { type: "text", nullable: false },
      color: { type: "text", nullable: false },
      icon: { type: "text", nullable: true },
    },
  },
  stores: {
    sqlName: "stores",
    columns: {
      label: { type: "text", nullable: false },
      position: { type: "double", nullable: false },
    },
  },
  /**
   * What the household buys again and again (ticket #164), in one order: that
   * of the tour of the house. Nothing of it is in the shopping list: it is
   * added there on demand, as an article typed by hand.
   */
  regularItems: {
    sqlName: "regular_items",
    columns: {
      label: { type: "text", nullable: false },
      /** Null: « Sans magasin ». */
      storeId: { type: "uuid", nullable: true, references: "stores" },
      /** Fractional (`positions.ts`). The last gesture wins, without a copy. */
      position: {
        type: "double",
        nullable: false,
        conflict: "last-gesture-wins",
        gestureTime: "positionChosenAt",
      },
      positionChosenAt: {
        type: "timestamp",
        nullable: false,
        conflict: "last-gesture-wins",
        gestureTime: "positionChosenAt",
      },
    },
  },
  dishes: {
    sqlName: "dishes",
    columns: {
      name: { type: "text", nullable: false },
      /** An http(s) address of a recipe (ticket #92). */
      recipeUrl: { type: "text", nullable: true, addedLater: { value: null } },
      /** Starter, main or dessert (ticket #93, `courses.ts`). */
      course: {
        type: "text",
        nullable: false,
        addedLater: { value: DEFAULT_COURSE },
      },
      /**
       * Usual store of a dish without ingredient, in the shopping list
       * (ticket #124). Kept when the dish gets ingredients, read again when
       * it has none left.
       */
      defaultStoreId: {
        type: "uuid",
        nullable: true,
        references: "stores",
        addedLater: { value: null },
      },
      /**
       * The dish that replaces this one once deleted (ticket #275): its meals
       * show that dish (`merged-dishes.ts`). Says nothing on a live dish.
       */
      mergedInto: {
        type: "uuid",
        nullable: true,
        references: "dishes",
        addedLater: { value: null },
      },
    },
  },
  dishCategories: {
    sqlName: "dish_categories",
    columns: {
      dishId: {
        type: "uuid",
        nullable: false,
        references: "dishes",
        indexed: true,
      },
      categoryId: {
        type: "uuid",
        nullable: false,
        references: "categories",
        indexed: true,
      },
    },
    ownedBy: { table: "dishes", column: "dishId" },
  },
  dishIngredients: {
    sqlName: "dish_ingredients",
    columns: {
      dishId: {
        type: "uuid",
        nullable: false,
        references: "dishes",
        indexed: true,
      },
      label: { type: "text", nullable: false },
      position: { type: "double", nullable: false },
      defaultStoreId: { type: "uuid", nullable: true, references: "stores" },
    },
    ownedBy: { table: "dishes", column: "dishId" },
  },
  mealDishes: {
    sqlName: "meal_dishes",
    columns: {
      date: { type: "date", nullable: false, indexed: true },
      slot: { type: "text", nullable: false },
      dishId: {
        type: "uuid",
        nullable: false,
        references: "dishes",
        indexed: true,
      },
    },
    serverColumns: CREATED_VERSION,
  },
  shoppingItems: {
    sqlName: "shopping_items",
    serverColumns: CREATED_VERSION,
    columns: {
      kind: { type: "text", nullable: false },
      label: { type: "text", nullable: true },
      mealDishId: {
        type: "uuid",
        nullable: true,
        references: "mealDishes",
        indexed: true,
      },
      dishIngredientId: {
        type: "uuid",
        nullable: true,
        references: "dishIngredients",
      },
      storeId: { type: "uuid", nullable: true, references: "stores" },
      storeOverridden: { type: "boolean", nullable: false },
      checked: {
        type: "boolean",
        nullable: false,
        conflict: "last-gesture-wins",
        gestureTime: "checkedAt",
      },
      checkedAt: {
        type: "timestamp",
        nullable: true,
        conflict: "last-gesture-wins",
        gestureTime: "checkedAt",
      },
      /**
       * Not urgent, for this list only (ticket #138): the article waits at
       * the bottom of its store. Null: never set, which a creation made for
       * another gesture sends, and which says nothing of a mark set
       * elsewhere. It counts only while set after the last check or
       * uncheck (`isNotUrgent`, `shopping-list.ts`).
       */
      notUrgent: {
        type: "boolean",
        nullable: true,
        conflict: "last-gesture-wins",
        gestureTime: "notUrgentAt",
        addedLater: { value: null },
        leftOutOfCopy: true,
      },
      notUrgentAt: {
        type: "timestamp",
        nullable: true,
        conflict: "last-gesture-wins",
        gestureTime: "notUrgentAt",
        addedLater: { value: null },
        leftOutOfCopy: true,
      },
      /**
       * Taken out of the list, for this occurrence only (ticket #159): an
       * article that comes from the menu, without touching the menu. Null:
       * never set; false: put back by « Annuler ». It counts only while set
       * after the last check or uncheck and the last « pas urgent »
       * (`isRemoved`, `shopping-list.ts`).
       */
      removed: {
        type: "boolean",
        nullable: true,
        conflict: "last-gesture-wins",
        gestureTime: "removedAt",
        addedLater: { value: null },
        leftOutOfCopy: true,
      },
      removedAt: {
        type: "timestamp",
        nullable: true,
        conflict: "last-gesture-wins",
        gestureTime: "removedAt",
        addedLater: { value: null },
        leftOutOfCopy: true,
      },
    },
    // Where the article goes as usual: its ingredient's store (ticket #148).
    startState: { storeId: null, storeOverridden: false },
  },
  mealNotes: {
    sqlName: "meal_notes",
    columns: {
      date: { type: "date", nullable: false, indexed: true, together: "meal" },
      slot: { type: "text", nullable: false, together: "meal" },
      label: { type: "text", nullable: false },
    },
  },
  /**
   * The note of a meal (ticket #179): « 6 personnes, invités ». Not a line of
   * the meal, unlike the free texts of `mealNotes`: a slot with a note alone
   * is not a planned meal, and nothing of it is in the shopping list.
   */
  mealRemarks: {
    sqlName: "meal_remarks",
    columns: {
      date: {
        type: "date",
        nullable: false,
        indexed: true,
        together: "meal",
      },
      slot: { type: "text", nullable: false, together: "meal" },
      label: { type: "text", nullable: false },
    },
  },
  // Ticket #91: the state, in the shopping list, of a planned dish that has
  // no ingredient (the line is the dish itself). A table of its own: a
  // device on the previous version leaves out a table it does not know,
  // where it would refuse a planned item without an ingredient.
  shoppingDishes: {
    sqlName: "shopping_dishes",
    columns: {
      mealDishId: {
        type: "uuid",
        nullable: false,
        references: "mealDishes",
        indexed: true,
      },
      /**
       * The store it was moved to. Null: where the dish goes as usual, the
       * default store of the household (ticket #101), unless
       * `storeOverridden`.
       */
      storeId: { type: "uuid", nullable: true, references: "stores" },
      /**
       * Put in a store by hand, « Sans magasin » included (ticket #101). A
       * device of before leaves it out: a line it moved to a store has
       * `storeId` only, which is enough to keep it there.
       */
      storeOverridden: {
        type: "boolean",
        nullable: false,
        addedLater: { value: false },
      },
      checked: {
        type: "boolean",
        nullable: false,
        conflict: "last-gesture-wins",
        gestureTime: "checkedAt",
      },
      checkedAt: {
        type: "timestamp",
        nullable: true,
        conflict: "last-gesture-wins",
        gestureTime: "checkedAt",
      },
      /**
       * Not urgent, for this list only (ticket #138): the article waits at
       * the bottom of its store. Null: never set, which a creation made for
       * another gesture sends, and which says nothing of a mark set
       * elsewhere. It counts only while set after the last check or
       * uncheck (`isNotUrgent`, `shopping-list.ts`).
       */
      notUrgent: {
        type: "boolean",
        nullable: true,
        conflict: "last-gesture-wins",
        gestureTime: "notUrgentAt",
        addedLater: { value: null },
        leftOutOfCopy: true,
      },
      notUrgentAt: {
        type: "timestamp",
        nullable: true,
        conflict: "last-gesture-wins",
        gestureTime: "notUrgentAt",
        addedLater: { value: null },
        leftOutOfCopy: true,
      },
      /**
       * Taken out of the list, for this occurrence only (ticket #159): an
       * article that comes from the menu, without touching the menu. Null:
       * never set; false: put back by « Annuler ». It counts only while set
       * after the last check or uncheck and the last « pas urgent »
       * (`isRemoved`, `shopping-list.ts`).
       */
      removed: {
        type: "boolean",
        nullable: true,
        conflict: "last-gesture-wins",
        gestureTime: "removedAt",
        addedLater: { value: null },
        leftOutOfCopy: true,
      },
      removedAt: {
        type: "timestamp",
        nullable: true,
        conflict: "last-gesture-wins",
        gestureTime: "removedAt",
        addedLater: { value: null },
        leftOutOfCopy: true,
      },
    },
    // Where the dish goes as usual: its own store, else the default store of
    // the household (ticket #148). A creation of before, or one that leaves
    // `storeOverridden` at false (`withoutUnsetLateColumns`), leaves it out.
    startState: { storeId: null, storeOverridden: false },
  },
  // Ticket #101: what the household sets once for the whole application.
  // One row, of a fixed identifier: two devices that choose at the same time
  // write the same row, where the last gesture wins, without a copy. A table
  // of its own: a device of before leaves it out, and changes it never.
  /**
   * The place of a label in a store, chosen by hand (ticket #138): one row
   * per store (« Sans magasin » included) and per label, kept after the list
   * is done, so that an article coming back takes its place again
   * (`shoppingPlaceId`). Never deleted.
   */
  shoppingPlaces: {
    sqlName: "shopping_places",
    columns: {
      /** Null: « Sans magasin ». */
      storeId: { type: "uuid", nullable: true, references: "stores" },
      /** `normalizeLabel` of the label: how a line is known again. */
      labelKey: { type: "text", nullable: false },
      /** Fractional (`positions.ts`). Null: no place (an undone placing). */
      position: {
        type: "double",
        nullable: true,
        conflict: "last-gesture-wins",
        gestureTime: "positionChosenAt",
      },
      positionChosenAt: {
        type: "timestamp",
        nullable: true,
        conflict: "last-gesture-wins",
        gestureTime: "positionChosenAt",
      },
    },
  },
  /**
   * The order of a store as a whole (ticket #138): one row per store,
   * « Sans magasin » included (`shoppingOrderId`). « Revenir à l'ordre
   * d'ajout » sets `resetAt`: the places chosen before it no longer
   * count, and none is written.
   */
  shoppingOrders: {
    sqlName: "shopping_orders",
    columns: {
      /** Null: « Sans magasin ». */
      storeId: { type: "uuid", nullable: true, references: "stores" },
      resetAt: {
        type: "timestamp",
        nullable: true,
        conflict: "last-gesture-wins",
        gestureTime: "resetChosenAt",
      },
      resetChosenAt: {
        type: "timestamp",
        nullable: true,
        conflict: "last-gesture-wins",
        gestureTime: "resetChosenAt",
      },
    },
  },
  householdSettings: {
    sqlName: "household_settings",
    columns: {
      /** Where the planned dishes without ingredient go; null: no store. */
      defaultStoreId: {
        type: "uuid",
        nullable: true,
        references: "stores",
        conflict: "last-gesture-wins",
        gestureTime: "defaultStoreChosenAt",
      },
      /** When the default store was last chosen, on the device. */
      defaultStoreChosenAt: {
        type: "timestamp",
        nullable: true,
        conflict: "last-gesture-wins",
        gestureTime: "defaultStoreChosenAt",
      },
      /**
       * How many days the planned period lasts, from today (ticket #127):
       * the Menus view and the shopping list. Null, or a value the screen
       * does not offer: 7 (`planLengthOf`).
       */
      planLength: {
        type: "integer",
        nullable: true,
        conflict: "last-gesture-wins",
        gestureTime: "planLengthChosenAt",
        addedLater: { value: null },
      },
      /** When the length of the period was last chosen, on the device. */
      planLengthChosenAt: {
        type: "timestamp",
        nullable: true,
        conflict: "last-gesture-wins",
        gestureTime: "planLengthChosenAt",
        addedLater: { value: null },
      },
    },
  },
} as const satisfies Record<string, TableDef>;

export type TableName = keyof typeof TABLES;

export const TABLE_NAMES = Object.keys(TABLES) as TableName[];

/**
 * Every column of a table: sync columns first, then the columns only the
 * server writes, then business columns.
 */
export function allColumns(table: TableName): Record<string, ColumnDef> {
  return {
    ...SYNC_COLUMNS,
    ...(TABLES[table] as TableDef).serverColumns,
    ...TABLES[table].columns,
  };
}

/** The columns of a table that only the server writes. */
export function serverOnlyColumns(table: TableName): string[] {
  return [
    ...SERVER_ONLY_COLUMNS,
    ...Object.keys((TABLES[table] as TableDef).serverColumns ?? {}),
  ];
}

/** Conflict policy of a column of a table. */
export function conflictPolicy(
  table: TableName,
  column: string,
): ConflictPolicy {
  return allColumns(table)[column]?.conflict ?? "duplicate";
}

/**
 * The timestamp column that holds the time of the gesture of a
 * "last-gesture-wins" column; undefined for any other column.
 */
export function gestureTimeOf(
  table: TableName,
  column: string,
): string | undefined {
  const def = allColumns(table)[column];
  return def?.conflict === "last-gesture-wins" ? def.gestureTime : undefined;
}

/**
 * The columns that make one value with this one (`together`), itself
 * included; the column alone when it stands by itself.
 */
export function togetherWith(table: TableName, column: string): string[] {
  const columns = allColumns(table);
  const name = columns[column]?.together;
  if (name === undefined) return [column];
  return Object.keys(columns).filter((key) => columns[key]!.together === name);
}

/**
 * The fields of a creation without the columns added later that it leaves at
 * their added-later value (ticket #138). The server fills them the same in a
 * new row; in an existing row a column left out is no wish, and a gesture
 * group left out entirely says nothing. A server of the previous version,
 * after a rollback, never receives a column it does not know.
 */
export function withoutUnsetLateColumns(
  table: TableName,
  fields: Record<string, unknown>,
): Record<string, unknown> {
  const columns: Record<string, ColumnDef> = TABLES[table].columns;
  return Object.fromEntries(
    Object.entries(fields).filter(
      ([name, value]) =>
        columns[name]?.addedLater === undefined ||
        !Object.is(value, columns[name].addedLater.value),
    ),
  );
}

/**
 * Whether the fields hold the start state of the table (ticket #148): each
 * of its columns left out or at its start value. False for a table without
 * one.
 */
export function isStartState(
  table: TableName,
  fields: Record<string, unknown>,
): boolean {
  const start = (TABLES[table] as TableDef).startState;
  if (start === undefined) return false;
  return Object.entries(start).every(
    ([name, value]) =>
      !Object.hasOwn(fields, name) || Object.is(fields[name], value),
  );
}

/** The columns of the start state of a table, if it has one. */
export function startStateColumns(table: TableName): string[] {
  return Object.keys((TABLES[table] as TableDef).startState ?? {});
}

/**
 * The fields of a creation that reaches an existing row, without the
 * columns of the start state when it gives them all at their start value
 * (ticket #148): the state the row starts in, not a gesture, which says
 * nothing of a store chosen elsewhere.
 */
export function withoutStartState(
  table: TableName,
  fields: Record<string, unknown>,
): Record<string, unknown> {
  if (!isStartState(table, fields)) return fields;
  const kept = { ...fields };
  for (const name of startStateColumns(table)) delete kept[name];
  return kept;
}

/**
 * The columns a copy flagged as a conflict starts without (ticket #138):
 * each set to null.
 */
export function leftOutOfCopy(table: TableName): Record<string, null> {
  return Object.fromEntries(
    Object.entries(allColumns(table))
      .filter(([, def]) => def.leftOutOfCopy === true)
      .map(([name]) => [name, null]),
  );
}

/** The timestamp columns of the gesture groups of a table. */
export function gestureTimeColumns(table: TableName): string[] {
  return Object.entries(allColumns(table))
    .filter(([name, def]) => def.gestureTime === name)
    .map(([name]) => name);
}

/** Postgres name of a column: `defaultStoreId` becomes `default_store_id`. */
export function toSqlName(column: string): string {
  return column.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

/**
 * Dexie store definitions: the primary key `id`, then the indexed columns.
 * Dexie stores every property of a row, indexed or not.
 */
export function dexieStores(): Record<TableName, string> {
  const stores = {} as Record<TableName, string>;
  for (const table of TABLE_NAMES) {
    const indexed = Object.entries(
      TABLES[table].columns as Record<string, ColumnDef>,
    )
      .filter(([, column]) => column.indexed)
      .map(([name]) => name);
    stores[table] = ["id", ...indexed].join(", ");
  }
  return stores;
}
