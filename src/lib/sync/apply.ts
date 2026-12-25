/**
 * Brings what the server answers into the local database.
 *
 * The local state is always "the state of the server, with the pending
 * mutations replayed on top" (ADR 0001, § 6.2): rows received from the
 * server replace the local ones, then the mutations still waiting for those
 * rows are applied again. Nothing here adds a mutation to the queue.
 *
 * A row that this version of the application cannot read is the exception
 * (ticket #219): it is noted, not stored, and the local one stays as it was,
 * the last version that could be read. What is written on it meanwhile says
 * so to the server (`baseVersion`), which overwrites nothing.
 */
import type { LocalDb } from "@/lib/local-db/db";
import {
  advanceCursor,
  advanceRereading,
  noteUnreadableRows,
  refuseIfLocked,
  storeMembers,
} from "@/lib/local-db/meta";
import type { Mutation } from "@/lib/local-db/mutations";
import { NO_MENTION } from "@/lib/local-db/resolve";
import { newRowDefaults, type Dataset } from "@/lib/model/schema";
import {
  gestureTimeColumns,
  gestureTimeOf,
  TABLE_NAMES,
  withoutStartState,
  withoutUnsetLateColumns,
  type TableName,
} from "@/lib/model/tables";

import type {
  PullResponse,
  PushResponse,
  RowRef,
  UnreadableRow,
} from "./protocol";

type AnyRow = Record<string, unknown> & {
  id: string;
  serverVersion: number | null;
  deletedAt: string | null;
};

const rowsOf = (db: LocalDb, table: TableName) =>
  db.table<AnyRow, string>(table);

/** The stores a sync writes: every synchronised table, the queue, the meta. */
function syncStores(db: LocalDb) {
  return [
    ...TABLE_NAMES.map((table) => db.table(table)),
    db.mutations,
    db.meta,
  ];
}

/**
 * Replaces local rows with those of the server, and removes those the server
 * does not have. Returns the identifiers of the rows concerned.
 */
async function storeServerRows(
  db: LocalDb,
  rows: Partial<Dataset>,
  missing: RowRef[] = [],
): Promise<Set<string>> {
  const affected = new Set<string>();
  for (const table of TABLE_NAMES) {
    const received = (rows[table] ?? []) as AnyRow[];
    if (received.length === 0) continue;
    const local = await rowsOf(db, table).bulkGet(
      received.map((row) => row.id),
    );
    // Never go back to an older version than the one already received.
    const newer = received.filter(
      (row, index) =>
        (local[index]?.serverVersion ?? 0) <= (row.serverVersion ?? 0),
    );
    await rowsOf(db, table).bulkPut(newer);
    for (const row of received) affected.add(row.id);
  }
  for (const { table, id } of missing) {
    await rowsOf(db, table).delete(id);
    affected.add(id);
  }
  return affected;
}

/**
 * The fields of a creation that reaches an existing row, without the gesture
 * groups it leaves entirely empty (ticket #127), or whose time it gives as
 * null, the state the row starts in (ticket #138): as on the server
 * (`push.ts`), they say nothing, so the row keeps its choice.
 */
function withoutEmptyGroups(
  table: TableName,
  fields: Record<string, unknown>,
): Record<string, unknown> {
  const kept = { ...fields };
  for (const time of gestureTimeColumns(table)) {
    const group = Object.keys(fields).filter(
      (name) => gestureTimeOf(table, name) === time,
    );
    const empty = group.every((name) => fields[name] == null);
    const startState = Object.hasOwn(fields, time) && fields[time] === null;
    if (group.length > 0 && (empty || startState)) {
      for (const name of group) delete kept[name];
    }
  }
  return kept;
}

/** Every row of an answer that is known for good: read, or not there. */
function settledRows(rows: Partial<Dataset>, missing: RowRef[] = []): RowRef[] {
  const read = TABLE_NAMES.flatMap((table) =>
    (rows[table] ?? []).map(({ id }) => ({ table, id })),
  );
  return [...read, ...missing];
}

/** Applies one pending mutation to the local row it aims at. */
async function replay(db: LocalDb, mutation: Mutation): Promise<void> {
  const table = rowsOf(db, mutation.table);
  const row = await table.get(mutation.rowId);
  if (mutation.type === "create") {
    await table.put(
      row === undefined
        ? ({
            ...newRowDefaults(),
            ...mutation.fields,
            id: mutation.rowId,
          } as AnyRow)
        : // Created on the other side too: wanting it is wanting it alive.
          {
            ...row,
            // What the server receives of it (`toPushed`), so that the row
            // shows what the server will make of it: neither empty groups
            // nor the store it starts in say anything (ticket #148).
            ...withoutStartState(
              mutation.table,
              withoutEmptyGroups(
                mutation.table,
                withoutUnsetLateColumns(mutation.table, mutation.fields),
              ),
            ),
            deletedAt: null,
          },
    );
    return;
  }
  // The server does not have the row, and neither does the queue: the
  // mutation will be rejected, there is nothing to show meanwhile.
  if (row === undefined) return;
  if (mutation.type === "update") {
    await table.put({ ...row, ...mutation.fields });
  } else if (row.deletedAt === null) {
    await table.put({ ...row, deletedAt: mutation.actedAt });
  }
}

/** Replays, in order, the pending mutations of the given rows. */
async function replayPending(db: LocalDb, rowIds: Set<string>): Promise<void> {
  if (rowIds.size === 0) return;
  const pending = await db.mutations
    .where("rowId")
    .anyOf([...rowIds])
    .sortBy("seq");
  for (const mutation of pending) await replay(db, mutation);
}

/**
 * Takes the answer to a push: the mutations the server processed leave the
 * queue (applied, set aside or rejected alike), and the rows they aimed at
 * take the state of the server. Returns how many mutations left the queue,
 * and the rows of the answer noted as unreadable for the first time.
 */
export function applyPushResponse(
  db: LocalDb,
  sent: Mutation[],
  response: PushResponse,
  unreadable: UnreadableRow[] = [],
): Promise<{ processed: number; noted: UnreadableRow[] }> {
  return db.transaction("rw", syncStores(db), async () => {
    // Signed out while the request was on its way: the answer is dropped.
    await refuseIfLocked(db);
    const sentById = new Map(sent.map((mutation) => [mutation.id, mutation]));
    const processed = response.results.filter((result) =>
      sentById.has(result.id),
    );
    await db.mutations
      .where("id")
      .anyOf(processed.map((result) => result.id))
      .delete();

    // A version of this device was set aside in a copy: the modifications
    // made since, still in the queue, continue that version. One offline
    // session produces one copy per row: the last one, if the server had to
    // set several aside. They were made without knowing what the answer
    // brings: neither the row in place, nor what became of the copy if it
    // was sorted meanwhile (ticket #185). So they keep the version known when
    // the first one was set aside, and the server settles them from there.
    const setAside = new Map<string, { copyId: string; baseVersion: number }>();
    for (const { id, conflict } of processed) {
      const { rowId, baseVersion } = sentById.get(id)!;
      if (conflict?.kind !== "edit" || conflict.rowId === rowId) continue;
      const known = setAside.get(rowId)?.baseVersion ?? baseVersion;
      setAside.set(rowId, {
        copyId: conflict.rowId,
        baseVersion: Math.min(known, baseVersion),
      });
    }
    // A mention they remove is that of the row in place, not of the copy.
    const isMention = (name: string) => Object.hasOwn(NO_MENTION, name);
    for (const [rowId, { copyId, baseVersion }] of setAside) {
      await db.mutations
        .where("rowId")
        .equals(rowId)
        .modify((mutation) => {
          mutation.baseVersion = Math.min(mutation.baseVersion, baseVersion);
          // A deletion still aims at the row in place, and so does a
          // mention removed alone.
          const { type, fields } = mutation;
          if (type !== "update" || Object.keys(fields).every(isMention)) {
            return;
          }
          mutation.rowId = copyId;
          mutation.fields = Object.fromEntries(
            Object.entries(fields).filter(([name]) => !isMention(name)),
          );
        });
    }

    const affected = await storeServerRows(db, response.rows, response.missing);
    await replayPending(db, affected);
    const settled = settledRows(response.rows, response.missing);
    const noted = await noteUnreadableRows(db, unreadable, settled);
    return { processed: processed.length, noted };
  });
}

/**
 * Takes a page of changes, and moves the cursor to its end. Returns the rows
 * of the page noted as unreadable for the first time.
 */
export function applyPullResponse(
  db: LocalDb,
  response: PullResponse,
  unreadable: UnreadableRow[] = [],
): Promise<UnreadableRow[]> {
  return db.transaction("rw", syncStores(db), async () => {
    await refuseIfLocked(db);
    const affected = await storeServerRows(db, response.rows);
    await replayPending(db, affected);
    await advanceCursor(db, response.cursor);
    await advanceRereading(db, response.cursor, response.hasMore);
    await storeMembers(db, response.members ?? []);
    return noteUnreadableRows(db, unreadable, settledRows(response.rows));
  });
}
