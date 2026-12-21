/**
 * The conflicts left to sort: what the counter of the shell counts, and what
 * the "conflicts to sort" screen will list (ADR 0001, § 6.2).
 *
 * A conflict is a live row that carries a mention:
 * - kind "edit": a copy that keeps the version of someone, next to the row
 *   it was copied from;
 * - kind "delete": a row someone wanted to delete, kept because the other
 *   member of the household changed it meanwhile.
 * Sorting one is an ordinary write: deleting the row, or removing its
 * mention. A row sorted that way is no longer counted.
 */
import {
  CONFLICT_KINDS,
  type ConflictKind,
  type Dataset,
  type Rows,
} from "@/lib/model/schema";
import { TABLE_NAMES, type TableName } from "@/lib/model/tables";

import type { LocalDb } from "./db";
import { readMemberNames } from "./meta";

export type Conflict = {
  [Table in TableName]: {
    table: Table;
    kind: ConflictKind;
    /** The row that carries the mention. */
    row: Rows[Table];
    /**
     * For a copy, the row it was copied from, deleted or not; null if this
     * device does not have it.
     */
    original: Rows[Table] | null;
    /** Account of who wrote the version set aside, or wanted to delete. */
    by: string;
    /** Their name, once a pull has told it; null before. */
    byName: string | null;
    /** When they did, on their device. */
    at: string;
  };
}[TableName];

type AnyRow = Rows[TableName];

/** Live rows of a table that carry a conflict mention, through the index. */
function flaggedRows(db: LocalDb, table: TableName) {
  return db
    .table<AnyRow, string>(table)
    .where("conflictKind")
    .anyOf([...CONFLICT_KINDS])
    .filter((row) => row.deletedAt === null);
}

/** Identifies a conflict: the table and the row that carries the mention. */
export const conflictKey = (table: TableName, rowId: string) =>
  `${table}:${rowId}`;

/** The keys of the conflicts left to sort, all tables together. */
export async function listConflictKeys(db: LocalDb): Promise<string[]> {
  const ids = await db.transaction("r", db.tables, () =>
    Promise.all(
      TABLE_NAMES.map(async (table) =>
        (await flaggedRows(db, table).primaryKeys()).map((id) =>
          conflictKey(table, id),
        ),
      ),
    ),
  );
  return ids.flat();
}

/** Number of conflicts left to sort, all tables together. */
export async function countConflicts(db: LocalDb): Promise<number> {
  const counts = await db.transaction("r", db.tables, () =>
    Promise.all(TABLE_NAMES.map((table) => flaggedRows(db, table).count())),
  );
  return counts.reduce((total, count) => total + count, 0);
}

/** The conflicts left to sort, most recent first. */
export function listConflicts(db: LocalDb): Promise<Conflict[]> {
  return db.transaction("r", db.tables, async () => {
    const names = await readMemberNames(db);
    const conflicts: Conflict[] = [];
    for (const table of TABLE_NAMES) {
      for (const row of await flaggedRows(db, table).toArray()) {
        if (row.conflictKind === null) continue;
        const original =
          row.conflictOf === null
            ? null
            : ((await db.table<AnyRow, string>(table).get(row.conflictOf)) ??
              null);
        conflicts.push({
          table,
          kind: row.conflictKind,
          row,
          original,
          by: row.conflictBy ?? "",
          byName:
            row.conflictBy === null ? null : (names[row.conflictBy] ?? null),
          at: row.conflictAt ?? "",
        } as Conflict);
      }
    }
    return conflicts.sort((a, b) => b.at.localeCompare(a.at));
  });
}

/**
 * The same list, from rows already read (a snapshot): what the screen of the
 * conflicts uses, with the rest of the snapshot to describe each of them.
 */
export function selectConflicts(
  dataset: Dataset,
  names: Record<string, string>,
): Conflict[] {
  const conflicts: Conflict[] = [];
  for (const table of TABLE_NAMES) {
    const rows = dataset[table] as AnyRow[];
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const row of rows) {
      if (row.deletedAt !== null || row.conflictKind === null) continue;
      conflicts.push({
        table,
        kind: row.conflictKind,
        row,
        original:
          row.conflictOf === null ? null : (byId.get(row.conflictOf) ?? null),
        by: row.conflictBy ?? "",
        byName:
          row.conflictBy === null ? null : (names[row.conflictBy] ?? null),
        at: row.conflictAt ?? "",
      } as Conflict);
    }
  }
  return conflicts.sort((a, b) => b.at.localeCompare(a.at));
}
