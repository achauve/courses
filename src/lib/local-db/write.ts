/**
 * The only way to write a synchronised row on the device.
 *
 * `write` opens one transaction over the synchronised tables and the queue:
 * every row written through its context adds its mutation to the queue in
 * that same transaction. Either both are stored or neither is, so a local
 * write never exists without its mutation, nor a mutation without its write.
 */
import { newId } from "@/lib/model/ids";
import {
  ROW_SCHEMAS,
  newRowDefaults,
  type Fields,
  type Rows,
} from "@/lib/model/schema";
import {
  TABLE_NAMES,
  gestureTimeOf,
  togetherWith,
  type TableName,
} from "@/lib/model/tables";

import type { LocalDb } from "./db";
import { readCursor, refuseIfLocked } from "./meta";
import type { MutationType } from "./mutations";

/**
 * Fields a write may change: the business fields, and two clearings: the
 * deletion mark (a row brought back) and the conflict mention (a conflict
 * sorted out). Only the server sets a mention or a deletion date.
 */
export type Changes<Table extends TableName> = Partial<
  Fields[Table] & {
    deletedAt: null;
    conflictOf: null;
    conflictKind: null;
    conflictBy: null;
    conflictAt: null;
  }
>;

export class RowNotFoundError extends Error {
  constructor(
    readonly table: TableName,
    readonly rowId: string,
  ) {
    super(`No row ${rowId} in ${table}`);
    this.name = "RowNotFoundError";
  }
}

export interface WriteContext {
  /** Time of the gesture, on the clock of the device. */
  readonly now: string;
  /** Reads a row, deleted or not. */
  get<Table extends TableName>(
    table: Table,
    id: string,
  ): Promise<Rows[Table] | undefined>;
  /** Reads rows of a table through one of its indexed columns. */
  where<Table extends TableName>(
    table: Table,
    column: keyof Fields[Table] & string,
    value: string,
  ): Promise<Rows[Table][]>;
  /** Reads every row of a table. */
  all<Table extends TableName>(table: Table): Promise<Rows[Table][]>;
  /** Creates a row. Fails if the identifier is already used. */
  create<Table extends TableName>(
    table: Table,
    id: string,
    fields: Fields[Table],
  ): Promise<void>;
  /**
   * Changes fields of a row. Only the fields whose value really changes are
   * written and queued; returns false when nothing changes.
   */
  update<Table extends TableName>(
    table: Table,
    id: string,
    changes: Changes<Table>,
  ): Promise<boolean>;
  /**
   * Logical deletion. Returns false when the row is already deleted.
   * `movedTo`: the row that takes over from it (`Mutation.movedTo`).
   */
  remove(
    table: TableName,
    id: string,
    options?: { movedTo?: string },
  ): Promise<boolean>;
  /**
   * Place in the queue of the first pending mutation of each row: the order
   * of creation of the rows the server does not know yet.
   */
  pendingOrder(): Promise<Map<string, number>>;
}

/**
 * What a form showed when it was opened (ticket #190). Changes received since
 * were not seen by the household: the gesture must not pretend they were.
 */
export interface Seen {
  /** How far the device had received the changes of the others. */
  cursor: number;
  /**
   * The version the form showed of these fields of a row (none: the whole
   * row, for a deletion); undefined for a row it did not show.
   */
  versionOf(rowId: string, fields: string[]): number | undefined;
}

export interface WriteOptions {
  /** Clock of the device; replaced in tests. */
  now?: () => Date;
  /** For a gesture made in a form; without it, the rows as they are now. */
  seen?: Seen;
}

type AnyRow = Rows[TableName] & Record<string, unknown>;

export function write<Result>(
  db: LocalDb,
  gesture: (context: WriteContext) => Promise<Result>,
  options: WriteOptions = {},
): Promise<Result> {
  const now = (options.now?.() ?? new Date()).toISOString();
  // One identifier for everything this gesture writes.
  const batchId = newId();

  const rows = (table: TableName) => db.table<AnyRow, string>(table);

  // Read once per gesture, inside its transaction: a sync that ends while
  // the gesture is written cannot make it look better informed than it was.
  let cursor: Promise<number> | undefined;

  // The list does not show an article whose dish has left its meal: writing it
  // comes from « Annuler » or from a list opened before. The server makes it
  // follow the dish if it was moved, as any gesture made without knowing of
  // the move (ticket #180). This device cannot tell a move from a removal:
  // for a removal, the server finds nothing to follow.
  const knownVersion = async (row: AnyRow) => {
    const known = await (cursor ??= readCursor(db));
    if (typeof row.mealDishId !== "string") return known;
    const dish = await db.mealDishes.get(row.mealDishId);
    if (dish === undefined || dish.deletedAt === null) return known;
    return Math.max(0, Math.min(known, (dish.serverVersion ?? 0) - 1));
  };

  const enqueue = async (
    table: TableName,
    type: MutationType,
    row: AnyRow,
    fields: Record<string, unknown>,
    movedTo?: string,
  ) =>
    db.mutations.add({
      id: newId(),
      batchId,
      table,
      rowId: row.id,
      type,
      fields,
      baseVersion: Math.min(
        row.serverVersion ?? 0,
        options.seen?.versionOf(row.id, Object.keys(fields)) ?? Infinity,
      ),
      knownVersion: Math.min(
        await knownVersion(row),
        options.seen?.cursor ?? Infinity,
      ),
      actedAt: now,
      ...(movedTo === undefined ? {} : { movedTo }),
    });

  const existing = async (table: TableName, id: string) => {
    const row = await rows(table).get(id);
    if (row === undefined) throw new RowNotFoundError(table, id);
    return row;
  };

  const context: WriteContext = {
    now,
    get: <Table extends TableName>(table: Table, id: string) =>
      db.table<Rows[Table], string>(table).get(id),
    where: <Table extends TableName>(
      table: Table,
      column: string,
      value: string,
    ) =>
      db
        .table<Rows[Table], string>(table)
        .where(column)
        .equals(value)
        .toArray(),
    all: <Table extends TableName>(table: Table) =>
      db.table<Rows[Table], string>(table).toArray(),

    async create(table, id, fields) {
      const row = ROW_SCHEMAS[table].parse({
        ...newRowDefaults(),
        ...fields,
        id,
      }) as AnyRow;
      await rows(table).add(row);
      // The validated values, not the ones received: labels are trimmed.
      const created = Object.fromEntries(
        Object.keys(fields).map((name) => [name, row[name]]),
      );
      await enqueue(table, "create", row, created);
    },

    async update(table, id, changes) {
      const before = await existing(table, id);
      // Validation also normalises the values (labels are trimmed).
      const after = ROW_SCHEMAS[table].parse({
        ...before,
        ...changes,
      }) as AnyRow;
      const changed = Object.keys(changes).filter(
        (name) => !Object.is(after[name], before[name]),
      );
      if (changed.length === 0) return false;
      // A new time of a last-gesture group sends the whole group: the server
      // writes only what it receives, and the time alone would keep the
      // value of an older gesture (ticket #138: marked « pas urgent » again,
      // a place chosen again after the order went back to the order of
      // addition).
      const times = new Set(
        changed.filter((name) => gestureTimeOf(table, name) === name),
      );
      for (const name of Object.keys(after)) {
        const time = gestureTimeOf(table, name);
        if (time !== undefined && times.has(time) && !changed.includes(name)) {
          changed.push(name);
        }
      }
      // Nor does one half of a value held in several columns go alone
      // (ticket #180): the server would mix it with the other half.
      for (const name of [...changed]) {
        for (const other of togetherWith(table, name)) {
          if (!changed.includes(other)) changed.push(other);
        }
      }
      await rows(table).put(after);
      await enqueue(
        table,
        "update",
        before,
        Object.fromEntries(changed.map((name) => [name, after[name]])),
      );
      return true;
    },

    async remove(table, id, { movedTo } = {}) {
      const before = await existing(table, id);
      if (before.deletedAt !== null) return false;
      await rows(table).put({ ...before, deletedAt: now });
      await enqueue(table, "delete", before, {}, movedTo);
      return true;
    },

    async pendingOrder() {
      const order = new Map<string, number>();
      await db.mutations.orderBy("seq").each((mutation) => {
        if (!order.has(mutation.rowId)) order.set(mutation.rowId, mutation.seq);
      });
      return order;
    },
  };

  return db.transaction(
    "rw",
    [...TABLE_NAMES.map((table) => db.table(table)), db.mutations, db.meta],
    // Dexie keeps the transaction alive across `await` only when the scope
    // itself is an async function: do not replace it with a plain arrow.
    async () => {
      // A form left open in another tab writes nothing once signed out.
      await refuseIfLocked(db);
      return gesture(context);
    },
  );
}
