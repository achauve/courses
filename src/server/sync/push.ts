/**
 * Applies the mutations a device sends, in order, in one transaction, and
 * decides what a conflict becomes (ADR 0001, § 6.2). Nothing a member of the
 * household wrote is ever overwritten or deleted by a stale mutation:
 *
 *   1. edit against edit: the incoming version goes to a copy flagged
 *      "edit", the row of the server is left alone;
 *   2. edit against delete and
 *   3. delete against edit: the row stays alive with the modification, and
 *      is flagged "delete" in the name of whoever wanted to delete it.
 *
 * The exceptions are the columns of the catalogue where the most recent
 * gesture wins: the checked state and « pas urgent » of a shopping item, the
 * order of the list, the settings of the household.
 */
import type { ClientBase } from "pg";

import { conflictCopyId } from "@/lib/model/ids";
import {
  ROW_SCHEMAS,
  isCategoryIcon,
  type Category,
  newRowDefaults,
  type ConflictKind,
  type Dataset,
} from "@/lib/model/schema";
import {
  TABLES,
  TABLE_NAMES,
  allColumns,
  conflictPolicy,
  gestureTimeColumns,
  gestureTimeOf,
  isStartState,
  leftOutOfCopy,
  startStateColumns,
  withoutStartState,
  type ColumnDef,
  type TableDef,
  type TableName,
} from "@/lib/model/tables";
import {
  pushedMutationSchema,
  type MutationResult,
  type PushResponse,
  type PushedMutation,
  type RowRef,
} from "@/lib/sync/protocol";
import type { Session } from "@/server/auth/session";

import {
  concurrentWrites,
  findProcessed,
  hasConcurrentChildWrite,
  record,
  type JournalEntry,
  type Outcome,
} from "./journal";
import {
  insertRow,
  lockRow,
  readRows,
  updateRow,
  type Db,
  type ServerRow,
} from "./rows";

/**
 * Advisory lock that serialises the pushes: versions are then handed out in
 * commit order, which is what makes them usable as a read cursor.
 */
export const SYNC_LOCK = 4_930_918;

const MARKER_COLUMNS = [
  "conflictOf",
  "conflictKind",
  "conflictBy",
  "conflictAt",
];

export interface PushInput {
  session: Session;
  deviceId: string;
  /** Mutations as received: each one is validated on its own. */
  mutations: { id: string }[];
  /** Clock of the server; replaced in tests. */
  now?: Date;
}

/** A mutation the server refuses for good. */
class Rejection extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = "Rejection";
  }
}

interface Context {
  db: Db;
  session: Session;
  deviceId: string;
  now: Date;
  /** Rows whose incoming version was set aside, by a mutation of this request. */
  copies: Map<string, SetAside>;
  /** Rows whose current state goes back to the device. */
  touched: Map<TableName, Set<string>>;
}

/** Where the version of a device was set aside, and what it knew by then. */
interface SetAside {
  copyId: string;
  /** The version of the row in place the device made its own from. */
  baseVersion: number;
}

type Fields = Record<string, unknown>;

/**
 * The version of this row the device made was set aside: what it did next,
 * in the same request, follows (`followSetAside`). Set aside again, in
 * another copy, it still knows no more than the first time.
 */
function setAside(
  context: Context,
  rowId: string,
  copyId: string,
  baseVersion: number,
): void {
  const before = context.copies.get(rowId)?.baseVersion ?? baseVersion;
  context.copies.set(rowId, {
    copyId,
    baseVersion: Math.min(before, baseVersion),
  });
}

function businessColumns(table: TableName): Record<string, ColumnDef> {
  return TABLES[table].columns;
}

function owner(table: TableName): TableDef["ownedBy"] {
  return (TABLES[table] as TableDef).ownedBy;
}

function touch(context: Context, table: TableName, id: string): void {
  let ids = context.touched.get(table);
  if (ids === undefined) context.touched.set(table, (ids = new Set()));
  ids.add(id);
}

/** A time given by a device, never later than the clock of the server. */
function clamp(context: Context, time: string): string {
  return Date.parse(time) > context.now.getTime()
    ? context.now.toISOString()
    : time;
}

/**
 * A time held as a value of a last-gesture group, never later than the
 * clock of the server either, like the time of the gesture: the time a
 * store went back to the order of addition (ticket #138).
 */
function clampedValue(
  context: Context,
  column: ColumnDef,
  value: unknown,
): unknown {
  return column.type === "timestamp" && typeof value === "string"
    ? clamp(context, value)
    : value;
}

/** Same value on both sides: texts are compared without surrounding spaces. */
function sameValue(column: ColumnDef, left: unknown, right: unknown): boolean {
  if (left === null || left === undefined) {
    return right === null || right === undefined;
  }
  if (right === null || right === undefined) return false;
  if (column.type === "timestamp") {
    return Date.parse(String(left)) === Date.parse(String(right));
  }
  if (typeof left === "string" && typeof right === "string") {
    return left.trim() === right.trim();
  }
  return Object.is(left, right);
}

function validate(table: TableName, candidate: Fields): ServerRow {
  const parsed = ROW_SCHEMAS[table].safeParse(candidate);
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path.join(".") ?? "";
    throw new Rejection(`invalid_row:${path}`);
  }
  // A device holds the pictograms of later versions as they are; the server
  // is the latest version, and writes only those it knows (ticket #95).
  const icon = table === "categories" ? (parsed.data as Category).icon : null;
  if (icon !== null && !isCategoryIcon(icon)) {
    throw new Rejection("invalid_row:icon");
  }
  return { ...candidate, ...parsed.data } as ServerRow;
}

/**
 * A creation carries every business field of the row, and nothing else. A
 * device older than a column `addedLater` leaves that one out: it takes the
 * value the catalogue gives.
 * Returns the fields, completed.
 */
function createdFields(mutation: PushedMutation): Fields {
  const columns = businessColumns(mutation.table);
  const fields: Fields = { ...mutation.fields };
  for (const name of Object.keys(fields)) {
    if (!Object.hasOwn(columns, name)) throw new Rejection("invalid_fields");
  }
  for (const [name, column] of Object.entries(columns)) {
    if (Object.hasOwn(fields, name)) continue;
    if (column.addedLater === undefined) throw new Rejection("invalid_fields");
    fields[name] = column.addedLater.value;
  }
  return fields;
}

/**
 * A modification may change business fields, restore a deleted row
 * (`deletedAt: null`) and remove a conflict mention (marker columns set to
 * null). It can neither delete nor flag a row by itself.
 */
function checkUpdatedFields(mutation: PushedMutation): void {
  const business = businessColumns(mutation.table);
  for (const [name, value] of Object.entries(mutation.fields)) {
    if (Object.hasOwn(business, name)) continue;
    const clearing = name === "deletedAt" || MARKER_COLUMNS.includes(name);
    if (!clearing || value !== null) throw new Rejection("invalid_fields");
  }
}

function pick(source: Fields, names: string[]): Fields {
  return Object.fromEntries(names.map((name) => [name, source[name]]));
}

function parentIdOf(table: TableName, row: Fields): string | null {
  const ownedBy = owner(table);
  return ownedBy === undefined ? null : (row[ownedBy.column] as string);
}

/** The mention put on a row kept alive against a deletion. */
function deleteMention(row: ServerRow, by: string, at: string): Fields {
  // A copy keeps the mention it already has: it is still to be sorted.
  if (row.conflictKind === "edit") return {};
  return {
    conflictOf: null,
    conflictKind: "delete",
    conflictBy: by,
    conflictAt: at,
  };
}

/** The applied deletion of another device, among concurrent writes. */
function concurrentDeletion(writes: JournalEntry[]): JournalEntry | undefined {
  return writes.findLast(
    (entry) => entry.type === "delete" && entry.outcome === "applied",
  );
}

/**
 * Condition 2, through a child: writing in a child of a row that another
 * device deleted meanwhile keeps that row alive, flagged.
 */
async function reviveParent(
  context: Context,
  mutation: PushedMutation,
  row: Fields,
): Promise<Outcome["conflict"]> {
  const ownedBy = owner(mutation.table);
  if (ownedBy === undefined) return undefined;
  const parentTable = ownedBy.table as TableName;
  const parentId = row[ownedBy.column] as string;
  const parent = await lockRow(context.db, parentTable, parentId);
  if (parent === undefined || parent.deletedAt === null) return undefined;
  const deletion = concurrentDeletion(
    await concurrentWrites(
      context.db,
      parentId,
      mutation.knownVersion,
      context.deviceId,
    ),
  );
  if (deletion === undefined) return undefined;
  await updateRow(context.db, parentTable, parentId, {
    deletedAt: null,
    ...deleteMention(parent, deletion.userId, deletion.actedAt),
  });
  touch(context, parentTable, parentId);
  return { kind: "delete", table: parentTable, rowId: parentId };
}

/**
 * What the mutation changes in the row, once the "last gesture wins" columns
 * are settled. They come in groups, each with the column that holds the time
 * of its gesture (`gestureTime` in the catalogue), and each group is settled
 * on its own: written only if this gesture is the most recent one of the
 * group. The time written is always that of the gesture (the time the
 * device gave, else the time of the mutation, never later than the clock of
 * the server): no column of a group is ever written without its time. A
 * creation of a row that exists leaves out the groups it gives empty.
 */
function resolveChanges(
  context: Context,
  mutation: PushedMutation,
  current: ServerRow,
  wanted: Fields,
): Fields {
  const columns = allColumns(mutation.table);
  const changes: Fields = {};
  const groups = new Map<string, string[]>();
  for (const [name, value] of Object.entries(wanted)) {
    const timeColumn = gestureTimeOf(mutation.table, name);
    if (timeColumn !== undefined) {
      groups.set(timeColumn, [...(groups.get(timeColumn) ?? []), name]);
    } else if (conflictPolicy(mutation.table, name) === "last-gesture-wins") {
      // A column of no group: never written (the catalogue tests rule it out).
      continue;
    } else if (!sameValue(columns[name]!, current[name], value)) {
      changes[name] = value;
    }
  }
  for (const [timeColumn, names] of groups) {
    // A creation sends every column: a group it gives empty, values and time
    // all null, says nothing of it (a device that set only the other group).
    // Nor does a group whose time it gives as null: the state the row starts
    // in, not a gesture (an article created « pas urgent », not checked yet:
    // ticket #138).
    if (
      mutation.type === "create" &&
      ([...names, timeColumn].every((name) => wanted[name] == null) ||
        (Object.hasOwn(wanted, timeColumn) && wanted[timeColumn] === null))
    ) {
      continue;
    }
    const incoming = clamp(
      context,
      (wanted[timeColumn] as string | null | undefined) ?? mutation.actedAt,
    );
    const latest = current[timeColumn] as string | null;
    // At the same time, the gesture that arrives last wins.
    if (latest !== null && Date.parse(incoming) < Date.parse(latest)) continue;
    for (const name of new Set([...names, timeColumn])) {
      const value =
        name === timeColumn
          ? incoming
          : clampedValue(context, columns[name]!, wanted[name]);
      if (!sameValue(columns[name]!, current[name], value)) {
        changes[name] = value;
      }
    }
  }
  return changes;
}

/**
 * The time of each gesture group a creation sets: the time the device gave,
 * never later than the clock of the server, or the time of the mutation when
 * the device left it out while setting a column of the group. A time given
 * as null is kept: the state the row starts in, not a gesture (an article
 * not checked yet).
 */
function gestureTimesOfCreation(
  context: Context,
  mutation: PushedMutation,
  fields: Fields,
): void {
  const columns = allColumns(mutation.table);
  for (const [name, value] of Object.entries(fields)) {
    if (gestureTimeOf(mutation.table, name) !== undefined) {
      fields[name] = clampedValue(context, columns[name]!, value);
    }
  }
  for (const timeColumn of gestureTimeColumns(mutation.table)) {
    const time = fields[timeColumn];
    if (typeof time === "string") {
      fields[timeColumn] = clamp(context, time);
    } else if (
      !Object.hasOwn(mutation.fields, timeColumn) &&
      Object.keys(mutation.fields).some(
        (name) =>
          name !== timeColumn &&
          gestureTimeOf(mutation.table, name) === timeColumn,
      )
    ) {
      fields[timeColumn] = clamp(context, mutation.actedAt);
    }
  }
}

const NOTHING_WRITTEN = { writtenRowId: null, serverVersion: null } as const;

/** A creation of a row the server does not have. */
async function applyCreation(
  context: Context,
  mutation: PushedMutation,
): Promise<Outcome> {
  const fields = createdFields(mutation);
  gestureTimesOfCreation(context, mutation, fields);
  const row = validate(mutation.table, {
    ...newRowDefaults(),
    ...fields,
    id: mutation.rowId,
  });
  const serverVersion = await insertRow(context.db, mutation.table, row);
  const conflict = await reviveParent(context, mutation, row);
  return {
    status: conflict === undefined ? "applied" : "conflict",
    conflict,
    writtenRowId: mutation.rowId,
    serverVersion,
    parentId: parentIdOf(mutation.table, row),
  };
}

/**
 * Whether a write of the journal wrote a column. A creation journalled with
 * the start state of its row wrote nothing of it (ticket #148): it was made
 * for another gesture, as `withoutStartState` reads it when it reaches an
 * existing row. A modification of those columns always counts.
 */
function wrote(table: TableName, entry: JournalEntry, name: string): boolean {
  if (!Object.hasOwn(entry.fields, name)) return false;
  return !(
    entry.type === "create" &&
    startStateColumns(table).includes(name) &&
    isStartState(table, entry.fields)
  );
}

/**
 * What the journal keeps of the changes of a creation that reaches an
 * existing row. One that changes part of the start state keeps all of it,
 * as the row now has it: otherwise « Sans magasin » chosen by hand
 * (`storeId` null, `storeOverridden` already true) would be journalled as
 * `storeId: null` alone, and read as the start state by `wrote` (ticket
 * #148).
 */
function journalledChanges(
  mutation: PushedMutation,
  current: ServerRow,
  changes: Fields,
): Fields {
  const start = startStateColumns(mutation.table);
  if (
    mutation.type !== "create" ||
    !start.some((name) => Object.hasOwn(changes, name))
  ) {
    return changes;
  }
  return { ...changes, ...pick({ ...current, ...changes }, start) };
}

/**
 * A modification, or a creation of a row that already exists: the same thing
 * created on two devices merges, field by field, like two modifications made
 * without knowing the row.
 */
async function applyChange(
  context: Context,
  mutation: PushedMutation,
  current: ServerRow,
): Promise<Outcome> {
  const { db, deviceId, session } = context;
  const { table } = mutation;
  // A column a creation left out is no wish: the row keeps its value. Nor is
  // the store it starts in (ticket #148): an article checked, or marked « pas
  // urgent », where another device moved it, is kept moved.
  let wanted: Fields = { ...mutation.fields };
  if (mutation.type === "create") {
    createdFields(mutation);
    wanted = withoutStartState(table, wanted);
    // Creating something is wanting it to exist.
    if (current.deletedAt !== null) wanted.deletedAt = null;
  } else {
    checkUpdatedFields(mutation);
  }

  const writes = await concurrentWrites(
    db,
    current.id,
    mutation.baseVersion,
    deviceId,
  );
  const changes = resolveChanges(context, mutation, current, wanted);
  const parentId = parentIdOf(table, { ...current, ...changes });
  const journalled = journalledChanges(mutation, current, changes);

  // Condition 2: another device deleted the row meanwhile. It stays alive,
  // with the modification, flagged in the name of who deleted it.
  const deletion =
    current.deletedAt === null ? undefined : concurrentDeletion(writes);
  if (deletion !== undefined) {
    const row = validate(table, {
      ...current,
      ...changes,
      deletedAt: null,
      ...deleteMention(current, deletion.userId, deletion.actedAt),
    });
    const written = [
      ...Object.keys(changes),
      "deletedAt",
      ...Object.keys(deleteMention(current, "", "")),
    ];
    const serverVersion = await updateRow(
      db,
      table,
      current.id,
      pick(row, [...new Set(written)]),
    );
    await reviveParent(context, mutation, row);
    return {
      status: "conflict",
      conflict: { kind: "delete", table, rowId: current.id },
      writtenRowId: current.id,
      serverVersion,
      parentId,
      fields: journalled,
    };
  }

  // Condition 1: a field this mutation changes was written meanwhile by
  // another device, to another value. The whole mutation goes to a copy.
  const contested = Object.keys(changes).filter(
    (name) =>
      Object.hasOwn(businessColumns(table), name) &&
      conflictPolicy(table, name) === "duplicate" &&
      writes.some((entry) => wrote(table, entry, name)),
  );
  if (contested.length > 0) {
    const copyId = conflictCopyId(mutation.id);
    // The version set aside is the one this mutation wants: a creation's own,
    // a column it leaves out at its added-later value (ticket #138), not at
    // the value of the row in place.
    const incoming =
      mutation.type === "create" ? createdFields(mutation) : wanted;
    const copy = validate(table, {
      ...current,
      ...pick(
        incoming,
        Object.keys(incoming).filter((name) =>
          Object.hasOwn(businessColumns(table), name),
        ),
      ),
      // A mark of the row in place, not of the version set aside: « pas
      // urgent » (ticket #138). Later gestures of this push may set it.
      ...leftOutOfCopy(table),
      id: copyId,
      deletedAt: null,
      conflictOf: current.id,
      conflictKind: "edit",
      conflictBy: session.userId,
      conflictAt: clamp(context, mutation.actedAt),
    });
    const serverVersion = await insertRow(db, table, copy);
    setAside(context, current.id, copyId, mutation.baseVersion);
    await reviveParent(context, mutation, copy);
    return {
      status: "conflict",
      conflict: { kind: "edit", table, rowId: copyId },
      writtenRowId: copyId,
      serverVersion,
      parentId: parentIdOf(table, copy),
    };
  }

  if (Object.keys(changes).length === 0) {
    return { status: "applied", ...NOTHING_WRITTEN, parentId };
  }
  const row = validate(table, { ...current, ...changes });
  const serverVersion = await updateRow(
    db,
    table,
    current.id,
    pick(row, Object.keys(changes)),
  );
  const conflict = await reviveParent(context, mutation, row);
  return {
    status: conflict === undefined ? "applied" : "conflict",
    conflict,
    writtenRowId: current.id,
    serverVersion,
    parentId,
    fields: journalled,
  };
}

/**
 * A modification of a row whose incoming version was set aside by a mutation
 * of this request, made for the first time or sent again because its answer
 * was lost: the device does not know it, and still sees the version it
 * wrote. The modification continues that version, in the copy, so that one
 * offline session produces one copy per row.
 *
 * But the copy may have been sorted, or changed, since (ticket #185): the
 * modification is then settled on the copy like any other, from what the
 * device knew when its version was set aside. A copy deleted comes back to
 * be sorted, and a value someone else gave it is not overwritten.
 */
async function followSetAside(
  context: Context,
  mutation: PushedMutation,
  copy: ServerRow,
  baseVersion: number,
): Promise<Outcome> {
  // A mention removed is that of the row in place, not of the copy.
  checkUpdatedFields(mutation);
  const fields = Object.fromEntries(
    Object.entries(mutation.fields).filter(
      ([name]) => !MARKER_COLUMNS.includes(name),
    ),
  );
  const writes = await concurrentWrites(
    context.db,
    copy.id,
    baseVersion,
    context.deviceId,
  );
  if (writes.length === 0 || Object.keys(fields).length === 0) {
    return applyToCopy(context, mutation, copy);
  }
  const outcome = await applyChange(
    context,
    { ...mutation, rowId: copy.id, baseVersion, fields },
    copy,
  );
  const { conflict } = outcome;
  if (conflict?.kind === "edit" && conflict.rowId !== copy.id) {
    setAside(context, mutation.rowId, conflict.rowId, baseVersion);
  }
  return outcome;
}

/** Continues a version set aside, in its copy that nobody else touched. */
async function applyToCopy(
  context: Context,
  mutation: PushedMutation,
  copy: ServerRow,
): Promise<Outcome> {
  const { table } = mutation;
  const columns = allColumns(table);
  const changes = Object.fromEntries(
    Object.entries(mutation.fields).filter(
      ([name, value]) =>
        Object.hasOwn(businessColumns(table), name) &&
        !sameValue(columns[name]!, copy[name], value),
    ),
  );
  const conflict = { kind: "edit", table, rowId: copy.id } as const;
  const parentId = parentIdOf(table, { ...copy, ...changes });
  if (Object.keys(changes).length === 0) {
    return { status: "conflict", conflict, ...NOTHING_WRITTEN, parentId };
  }
  const row = validate(table, { ...copy, ...changes });
  const serverVersion = await updateRow(
    context.db,
    table,
    copy.id,
    pick(row, Object.keys(changes)),
  );
  await reviveParent(context, mutation, row);
  return {
    status: "conflict",
    conflict,
    writtenRowId: copy.id,
    serverVersion,
    parentId,
    fields: changes,
  };
}

async function applyDeletion(
  context: Context,
  mutation: PushedMutation,
): Promise<Outcome> {
  const { db, deviceId, session } = context;
  const { table } = mutation;
  const current = await lockRow(db, table, mutation.rowId);
  if (current === undefined) throw new Rejection("unknown_row");
  const parentId = parentIdOf(table, current);
  // Deleted on both sides: nothing to do, and nothing to flag.
  if (current.deletedAt !== null) {
    return { status: "applied", ...NOTHING_WRITTEN, parentId };
  }

  // Condition 3: another device wrote something else than a deletion, in the
  // row or in one of its children, that this device had not seen.
  const writes = await concurrentWrites(
    db,
    current.id,
    mutation.baseVersion,
    deviceId,
  );
  const modified =
    writes.some((entry) => entry.type !== "delete") ||
    (await hasConcurrentChildWrite(
      db,
      current.id,
      mutation.knownVersion,
      deviceId,
    ));
  if (modified) {
    const mention = deleteMention(
      current,
      session.userId,
      clamp(context, mutation.actedAt),
    );
    const kind: ConflictKind = current.conflictKind ?? "delete";
    const conflict = { kind, table, rowId: current.id };
    if (Object.keys(mention).length === 0) {
      return { status: "conflict", conflict, ...NOTHING_WRITTEN, parentId };
    }
    const serverVersion = await updateRow(db, table, current.id, mention);
    return {
      status: "conflict",
      conflict,
      writtenRowId: current.id,
      serverVersion,
      parentId,
    };
  }

  const serverVersion = await updateRow(db, table, current.id, {
    deletedAt: clamp(context, mutation.actedAt),
  });
  return {
    status: "applied",
    writtenRowId: current.id,
    serverVersion,
    parentId,
  };
}

async function apply(
  context: Context,
  mutation: PushedMutation,
): Promise<Outcome> {
  const followed = context.copies.get(mutation.rowId);
  if (mutation.type === "delete") {
    // It aims at the row in place. The device may have received its current
    // version, but only under the one it wrote: it did not see it (#185).
    const baseVersion = Math.min(
      mutation.baseVersion,
      followed?.baseVersion ?? mutation.baseVersion,
    );
    return applyDeletion(context, { ...mutation, baseVersion });
  }

  if (mutation.type === "update" && followed !== undefined) {
    const copy = await lockRow(context.db, mutation.table, followed.copyId);
    if (copy !== undefined) {
      return followSetAside(context, mutation, copy, followed.baseVersion);
    }
  }

  const current = await lockRow(context.db, mutation.table, mutation.rowId);
  if (current !== undefined) return applyChange(context, mutation, current);
  if (mutation.type === "update") throw new Rejection("unknown_row");
  return applyCreation(context, mutation);
}

/**
 * Errors of Postgres that are the fault of the data sent (integrity
 * constraint, invalid value): the mutation is rejected. Anything else is a
 * failure of the server, and fails the whole push.
 */
function dataErrorReason(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const { code, constraint } = error as {
    code?: unknown;
    constraint?: unknown;
  };
  if (typeof code !== "string" || !/^2[23]/.test(code)) return undefined;
  return typeof constraint === "string"
    ? `constraint:${constraint}`
    : `data:${code}`;
}

/**
 * Applies one mutation and records it, in a savepoint: whatever it wrote is
 * undone if it turns out to be invalid, and the following mutations are not
 * affected.
 */
async function processMutation(
  context: Context,
  mutation: PushedMutation,
): Promise<Outcome> {
  const { db } = context;
  const author = {
    userId: context.session.userId,
    deviceId: context.deviceId,
  };
  let rejected: Outcome;
  await db.query("savepoint mutation");
  try {
    const outcome = await apply(context, mutation);
    // Foreign keys are deferred: check them now, while the mutation that
    // breaks one can still be undone alone.
    await db.query("set constraints all immediate");
    // Recorded with what it wrote: a mutation the journal cannot hold (a
    // character jsonb refuses) is undone like any other invalid one, instead
    // of failing the push every time the device sends its queue again.
    await record(db, author, mutation, outcome);
    await db.query("release savepoint mutation");
    return outcome;
  } catch (error) {
    await db.query("rollback to savepoint mutation");
    const reason =
      error instanceof Rejection ? error.reason : dataErrorReason(error);
    if (reason === undefined) throw error;
    rejected = {
      status: "rejected",
      reason,
      ...NOTHING_WRITTEN,
      parentId: null,
    };
  } finally {
    await db.query("set constraints all deferred");
  }

  await db.query("savepoint mutation");
  try {
    await record(db, author, mutation, rejected);
    await db.query("release savepoint mutation");
  } catch (error) {
    await db.query("rollback to savepoint mutation");
    // Not recordable either: it leaves no trace, and will be refused the
    // same way if it comes back.
    if (dataErrorReason(error) === undefined) throw error;
  }
  return rejected;
}

function toResult(id: string, outcome: Outcome): MutationResult {
  return {
    id,
    status: outcome.status,
    ...(outcome.conflict === undefined ? {} : { conflict: outcome.conflict }),
    ...(outcome.reason === undefined ? {} : { reason: outcome.reason }),
  };
}

/**
 * Processes a push in one transaction. The caller gives a connection of its
 * own; a failure leaves the database as it was, and the device sends the
 * same mutations again.
 */
export async function processPush(
  client: Pick<ClientBase, "query">,
  input: PushInput,
): Promise<PushResponse> {
  const context: Context = {
    db: client,
    session: input.session,
    deviceId: input.deviceId,
    now: input.now ?? new Date(),
    copies: new Map(),
    touched: new Map(),
  };
  const results: MutationResult[] = [];
  const aimed: RowRef[] = [];

  await client.query("begin");
  try {
    await client.query("select pg_advisory_xact_lock($1)", [SYNC_LOCK]);

    for (const received of input.mutations) {
      // Already processed: same answer as the first time, nothing applied.
      const processed = await findProcessed(client, received.id);
      if (processed !== undefined) {
        const { table, rowId, baseVersion, result } = processed;
        results.push(result);
        aimed.push({ table, id: rowId });
        touch(context, table, rowId);
        if (result.conflict !== undefined) {
          touch(context, result.conflict.table, result.conflict.rowId);
          if (
            result.conflict.kind === "edit" &&
            result.conflict.rowId !== rowId
          ) {
            setAside(context, rowId, result.conflict.rowId, baseVersion);
          }
        }
        continue;
      }

      const parsed = pushedMutationSchema.safeParse(received);
      if (!parsed.success) {
        // Not even a mutation: nothing to record, and it will be refused the
        // same way if it comes back.
        results.push({
          id: received.id,
          status: "rejected",
          reason: "invalid_mutation",
        });
        continue;
      }
      const mutation = parsed.data;
      const outcome = await processMutation(context, mutation);
      results.push(toResult(mutation.id, outcome));
      aimed.push({ table: mutation.table, id: mutation.rowId });
      touch(context, mutation.table, mutation.rowId);
      if (outcome.conflict !== undefined) {
        touch(context, outcome.conflict.table, outcome.conflict.rowId);
      }
    }

    const rows: Partial<Record<TableName, ServerRow[]>> = {};
    const found = new Set<string>();
    for (const table of TABLE_NAMES) {
      const ids = context.touched.get(table);
      if (ids === undefined) continue;
      const current = await readRows(client, table, [...ids]);
      if (current.length > 0) rows[table] = current;
      for (const row of current) found.add(row.id);
    }
    const missing = aimed.filter(
      (ref, index) =>
        !found.has(ref.id) &&
        aimed.findIndex((other) => other.id === ref.id) === index,
    );

    await client.query("commit");
    return { results, rows: rows as Partial<Dataset>, missing };
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}
