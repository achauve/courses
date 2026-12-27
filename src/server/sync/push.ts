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
 *
 * A dish moved to another meal is deleted and created again (ticket #180):
 * what another device did meanwhile on its articles in the shopping list
 * follows it, under the same rules (`moves.ts`). Planned again in the meal it
 * left, its articles are to buy again there (`buyAgain`, ticket #198).
 */
import type { ClientBase } from "pg";

import {
  PUSH_LOCK_TIMEOUT_MS,
  STATEMENT_TIMEOUT_MS,
  beginBounded,
  limitStatements,
} from "@/db/bounded";
import { conflictCopyId, deterministicId } from "@/lib/model/ids";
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
  togetherWith,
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
import { note } from "@/server/observability/api-log";

import {
  concurrentWrites,
  findProcessed,
  hasConcurrentChildWrite,
  lastMoveVersion,
  leftByMove,
  record,
  TO_BUY_AGAIN,
  type Departure,
  type JournalEntry,
  type Move,
  type Outcome,
} from "./journal";
import {
  carriedWrite,
  departureOf,
  gesturesAtArrival,
  gesturesOnState,
  isSameDishElsewhere,
  isStateTable,
  isWriteOfMove,
  journeyOf,
  leavingGesture,
  lateStateWrites,
  marksToPutBack,
  marksToTakeOff,
  moveCopiesOfStates,
  moveStateCopies,
  timesBefore,
  untouchedGroup,
  type Arrival,
  type StateWrite,
} from "./moves";
import {
  insertRow,
  liveCopies,
  lockRow,
  readRows,
  updateRow,
  UnreadableRowError,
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
  /** Those of the request, as received. */
  mutations: readonly Partial<PushedMutation>[];
  now: Date;
  /** Rows whose incoming version was set aside, by a mutation of this request. */
  copies: Map<string, SetAside>;
  /** Rows whose current state goes back to the device. */
  touched: Map<TableName, Set<string>>;
  /**
   * Version of the last move of a dish, 0 if there was none; read once, when
   * the first state of an article is written. A device that knows it has
   * nothing to follow (`followMove`).
   */
  lastMove?: number;
  /** What `putMarksBack` gave up, `table.column`: told in the log. */
  leftOut: Set<string>;
}

/** Where the version of a device was set aside, and what it knew by then. */
interface SetAside {
  copyId: string;
  /** The version of the row in place the device made its own from. */
  baseVersion: number;
}

type Fields = Record<string, unknown>;

/** A write carried to the row that takes over after a move (`moves.ts`). */
interface Carried {
  /** The state row it was written on. */
  from: string;
  /** How the dish came there; none when it had left already. */
  arrival?: Arrival;
}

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
 * The mutation with every time it gives as a value brought back to the clock
 * of the server: the times of the gestures, and those held as a value, like
 * the return of a store to the order of addition (ticket #138). Done once,
 * before anything else, so that no way to a row can leave it out (ticket
 * #219).
 *
 * Not `actedAt`: two mutations with the same one are one gesture, and those
 * of a device ahead of the server would all get the same.
 */
function withClampedTimes(
  context: Context,
  mutation: PushedMutation,
): PushedMutation {
  const columns = businessColumns(mutation.table);
  const fields = Object.fromEntries(
    Object.entries(mutation.fields).map(([name, value]) => [
      name,
      Object.hasOwn(columns, name) &&
      columns[name]!.type === "timestamp" &&
      typeof value === "string"
        ? clamp(context, value)
        : value,
    ]),
  );
  return { ...mutation, fields };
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

function parseRow(table: TableName, candidate: Fields) {
  try {
    return ROW_SCHEMAS[table].safeParse(candidate);
  } catch (error) {
    // No identifier can be derived from a text that is not well formed (half
    // of a surrogate pair): refused alone, instead of failing the push every
    // time the device sends its queue again.
    if (error instanceof URIError) throw new Rejection("invalid_row:text");
    throw error;
  }
}

function validate(table: TableName, candidate: Fields): ServerRow {
  const parsed = parseRow(table, candidate);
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
    ...deleteMention(parent, deletion.userId, clamp(context, deletion.actedAt)),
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
      const value = name === timeColumn ? incoming : wanted[name];
      if (!sameValue(columns[name]!, current[name], value)) {
        changes[name] = value;
      }
    }
  }
  return changes;
}

/**
 * The time of each gesture group a creation sets: the time the device gave,
 * or the time of the mutation, never later than the clock of the server, when
 * the device left it out while setting a column of the group. A time given
 * as null is kept: the state the row starts in, not a gesture (an article
 * not checked yet).
 */
function gestureTimesOfCreation(
  context: Context,
  mutation: PushedMutation,
  fields: Fields,
): void {
  for (const timeColumn of gestureTimeColumns(mutation.table)) {
    if (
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
 * existing row. A modification of those columns always counts. Nor did a
 * creation choose the meal of a text against a move: it was written for the
 * meal, wherever it goes (ticket #180).
 */
function wrote(table: TableName, entry: JournalEntry, name: string): boolean {
  if (!Object.hasOwn(entry.fields, name)) return false;
  if (entry.type !== "create") return true;
  if (isPlace(table, name)) return false;
  return !(
    startStateColumns(table).includes(name) && isStartState(table, entry.fields)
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

/** Whether a column is part of the meal a text is in (`together`). */
const isPlace = (table: TableName, name: string) =>
  togetherWith(table, name).length > 1;

/** Whether a modification only takes a text to another meal. */
function isMoveOfText(table: TableName, fields: Fields): boolean {
  const names = Object.keys(fields);
  return names.length > 0 && names.every((name) => isPlace(table, name));
}

function withoutPlace(table: TableName, fields: Fields): Fields {
  return Object.fromEntries(
    Object.entries(fields).filter(([name]) => !isPlace(table, name)),
  );
}

/** Whether a version set aside is in the same meal as its original. */
function isBeside(table: TableName, copy: ServerRow, original: ServerRow) {
  const columns = allColumns(table);
  return Object.keys(columns)
    .filter((name) => isPlace(table, name))
    .every((name) => sameValue(columns[name]!, copy[name], original[name]));
}

/**
 * The original of a version set aside, when the mutation moves that version
 * to another meal and the original is to go there too: one offline session
 * corrected a text, which was set aside, and moved its meal, which nobody
 * else did. Undefined when the move itself is contested. `setAside`: the copy
 * made of the row the mutation aims at, when it does not aim at one itself.
 * Contested by what the device had not received: on a copy, `baseVersion` is
 * that of the copy, and says nothing of the original. A device that had
 * received the copy sees two texts, and says where each one goes.
 */
async function originalToMove(
  context: Context,
  mutation: PushedMutation,
  setAside: ServerRow | undefined,
): Promise<ServerRow | undefined> {
  const { table, fields, knownVersion } = mutation;
  if (!isMoveOfText(table, fields)) return undefined;
  const copy = setAside ?? (await lockRow(context.db, table, mutation.rowId));
  if (copy === undefined || copy.conflictOf === null) return undefined;
  const original = await lockRow(context.db, table, copy.conflictOf);
  if (
    original === undefined ||
    original.deletedAt !== null ||
    !isBeside(table, copy, original)
  ) {
    return undefined;
  }
  const [birth] = await concurrentWrites(context.db, copy.id, 0, null);
  if (birth !== undefined && birth.serverVersion <= knownVersion) {
    return undefined;
  }
  const writes = await concurrentWrites(
    context.db,
    original.id,
    knownVersion,
    context.deviceId,
  );
  const contested = writes.some((entry) =>
    Object.keys(fields).some((name) => wrote(table, entry, name)),
  );
  return contested ? undefined : original;
}

/**
 * Makes the copies of a row follow it when it changes meal (ticket #180): a
 * copy holds the day and the slot its row had when it was set aside, and
 * keeping its text would bring the row back there. So a copy is in another
 * meal than its row only when the move itself is what is to be sorted. Not
 * journalled: it is no gesture on the copy, and must not contest that of
 * whoever sorts it meanwhile.
 */
async function moveCopies(
  context: Context,
  { table }: PushedMutation,
  current: ServerRow,
  changes: Fields,
): Promise<void> {
  const place = Object.keys(allColumns(table)).filter((name) =>
    isPlace(table, name),
  );
  if (!place.some((name) => Object.hasOwn(changes, name))) return;
  for (const copy of await liveCopies(context.db, table, current.id)) {
    if (!isBeside(table, copy, current)) continue;
    const fields = pick({ ...current, ...changes }, place);
    await updateRow(context.db, table, copy.id, fields);
    touch(context, table, copy.id);
  }
}

/**
 * For a write that followed a dish to another meal: the gestures of the
 * article there, given back the time they were really made at, where the
 * move or an earlier stay of the dish left another. What shows is the same,
 * and the write is then judged like any other.
 */
async function restoredGestures(
  { db }: Context,
  { table }: PushedMutation,
  current: ServerRow,
  arrival?: Arrival,
): Promise<Fields> {
  if (arrival === undefined || !isStateTable(table)) return {};
  const made = await gesturesAtArrival(db, table, current, arrival);
  if (made === undefined) return {};
  const columns = allColumns(table);
  const gestures: Fields = {};
  for (const time of gestureTimeColumns(table)) {
    const before = (made.times[time] ?? null) as string | null;
    const since = made.since[time];
    // What another device did there without knowing may be the older one.
    const isSince =
      since !== undefined &&
      (before === null ||
        Date.parse(since[time] as string) >= Date.parse(before));
    if (isSince) Object.assign(gestures, since);
    else if (before === null) {
      Object.assign(gestures, untouchedGroup(table, time));
    } else gestures[time] = before;
  }
  return pick(
    gestures,
    Object.keys(gestures).filter(
      (name) => !sameValue(columns[name]!, current[name], gestures[name]),
    ),
  );
}

/**
 * The same for a write that creates the state of the article there: the move
 * had nothing to write for it, and what was done since in a meal the dish
 * went through is only in the journal. The later gestures are kept.
 */
async function withLaterGestures(
  { db }: Context,
  mutation: PushedMutation,
  arrival?: Arrival,
): Promise<PushedMutation> {
  const { table, fields } = mutation;
  if (arrival === undefined || !isStateTable(table)) return mutation;
  const made = await gesturesAtArrival(db, table, fields, arrival);
  const later = Object.entries(made?.since ?? {}).filter(
    ([time, gesture]) =>
      typeof fields[time] !== "string" ||
      Date.parse(gesture[time] as string) > Date.parse(fields[time]),
  );
  return {
    ...mutation,
    fields: Object.assign(
      { ...fields },
      ...later.map(([, gesture]) => gesture),
    ) as Fields,
  };
}

/**
 * A modification, or a creation of a row that already exists: the same thing
 * created on two devices merges, field by field, like two modifications made
 * without knowing the row. `carried`: the mutation follows a dish that moved.
 * What the moves of this dish wrote in the row only carried its state over,
 * and is no gesture on it.
 */
async function applyChange(
  context: Context,
  mutation: PushedMutation,
  current: ServerRow,
  carried?: Carried,
  arrival = carried?.arrival,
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
    // The note of a meal written on both sides, that has moved since with
    // its meal (ticket #180): it was written for the meal, wherever it is.
    else wanted = withoutPlace(table, wanted);
  } else {
    checkUpdatedFields(mutation);
  }

  const writes =
    carried !== undefined && isStateTable(table)
      ? await gesturesOnState(
          db,
          table,
          current,
          mutation.baseVersion,
          deviceId,
          new Set([carried.from]),
        )
      : await concurrentWrites(db, current.id, mutation.baseVersion, deviceId);
  const restored = await restoredGestures(context, mutation, current, arrival);
  const changes = {
    ...restored,
    ...resolveChanges(context, mutation, { ...current, ...restored }, wanted),
  };
  const parentId = parentIdOf(table, { ...current, ...changes });
  const journalled = journalledChanges(mutation, current, changes);

  // Condition 2: another device deleted the row meanwhile. It stays alive,
  // with the modification, flagged in the name of who deleted it.
  const deletion =
    current.deletedAt === null ? undefined : concurrentDeletion(writes);
  if (
    deletion !== undefined &&
    current.conflictOf !== null &&
    isMoveOfText(table, changes)
  ) {
    // A version set aside, sorted meanwhile: that its meal moved is no
    // reason to bring it back when the row in place went there too (ticket
    // #180). Otherwise the move is to be sorted, and comes back with it.
    const original = await lockRow(db, table, current.conflictOf);
    if (
      original !== undefined &&
      original.deletedAt === null &&
      isBeside(table, { ...current, ...changes }, original)
    ) {
      return { status: "applied", ...NOTHING_WRITTEN, parentId };
    }
  }
  if (deletion !== undefined) {
    const row = validate(table, {
      ...current,
      ...changes,
      deletedAt: null,
      ...deleteMention(
        current,
        deletion.userId,
        clamp(context, deletion.actedAt),
      ),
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
    await moveCopies(context, mutation, current, changes);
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
      // A value in several columns is contested whole (ticket #180).
      writes.some((entry) =>
        togetherWith(table, name).some((part) => wrote(table, entry, part)),
      ),
  );
  if (contested.length > 0) {
    const copyId = conflictCopyId(mutation.id);
    // The version set aside is the one this mutation wants: a creation's own,
    // a column it leaves out at its added-later value (ticket #138), not at
    // the value of the row in place.
    const incoming =
      mutation.type === "create"
        ? withoutPlace(table, createdFields(mutation))
        : wanted;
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
  await moveCopies(context, mutation, current, changes);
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
  const movedTo = await checkedMove(context, mutation, current);
  // Deleted on both sides: nothing to do, and nothing to flag.
  if (current.deletedAt !== null) {
    return { status: "applied", ...NOTHING_WRITTEN, parentId, movedTo };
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
      return {
        status: "conflict",
        conflict,
        ...NOTHING_WRITTEN,
        parentId,
        movedTo,
      };
    }
    const serverVersion = await updateRow(db, table, current.id, mention);
    return {
      status: "conflict",
      conflict,
      writtenRowId: current.id,
      serverVersion,
      parentId,
      movedTo,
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
    movedTo,
  };
}

/**
 * The meal a deletion says its dish was moved to, if it holds: the same dish
 * in another meal. Anything else is left out, and the deletion stays an
 * ordinary one.
 */
async function checkedMove(
  context: Context,
  mutation: PushedMutation,
  current: ServerRow,
): Promise<string | undefined> {
  const { movedTo, table } = mutation;
  if (movedTo === undefined || table !== "mealDishes") return undefined;
  const target = await lockRow(context.db, table, movedTo);
  return isSameDishElsewhere(current, target) ? movedTo : undefined;
}

async function apply(
  context: Context,
  mutation: PushedMutation,
  carried?: Carried,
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

  if (mutation.type === "update") {
    const copy =
      followed === undefined
        ? undefined
        : await lockRow(context.db, mutation.table, followed.copyId);
    const original = await originalToMove(context, mutation, copy);
    if (original !== undefined) {
      touch(context, mutation.table, original.id);
      return applyChange(context, mutation, original);
    }
    if (copy !== undefined) {
      return followSetAside(context, mutation, copy, followed!.baseVersion);
    }
  }

  const current = await lockRow(context.db, mutation.table, mutation.rowId);
  if (current !== undefined) {
    const journey = carried
      ? []
      : await lateJourney(context, mutation, current);
    const arrival =
      carried?.arrival ?? (await returnOf(context, mutation, journey));
    const outcome = await applyChange(
      context,
      mutation,
      current,
      carried,
      arrival,
    );
    await buyAgain(context, mutation, current, outcome);
    return followMove(context, mutation, outcome, journey);
  }
  if (mutation.type === "update") throw new Rejection("unknown_row");
  const journey = carried
    ? []
    : await lateJourney(context, mutation, mutation.fields);
  const arrival =
    carried?.arrival ?? (await returnOf(context, mutation, journey));
  const creation = await withLaterGestures(context, mutation, arrival);
  const created = await applyCreation(context, creation);
  // Journalled as it was written.
  const outcome =
    creation === mutation ? created : { ...created, fields: creation.fields };
  return followMove(context, mutation, outcome, journey);
}

/**
 * After a dish came back in a meal: if it had left it by a move, what was
 * bought left with it, and its articles are to buy again (ticket #198). Not
 * when a move brings it back, with its own state; nor when the device had
 * not received the move that took it away.
 */
async function buyAgain(
  context: Context,
  { id, table, rowId, knownVersion, actedAt }: PushedMutation,
  before: ServerRow,
  outcome: Outcome,
): Promise<void> {
  const { db, deviceId } = context;
  if (table !== "mealDishes" || before.deletedAt === null) return;
  if (outcome.writtenRowId !== rowId) return;
  // The deletion that ends a move is behind, in the same gesture.
  const isMove = context.mutations.some(
    (other) =>
      other.type === "delete" &&
      other.movedTo === rowId &&
      other.actedAt === actedAt,
  );
  if (isMove || !(await leftByMove(db, rowId, knownVersion, deviceId))) return;
  const marks = await marksToTakeOff(db, rowId, knownVersion, deviceId);
  await writeStates(
    context,
    marks,
    { id, knownVersion, actedAt },
    TO_BUY_AGAIN,
  );
}

/** Writes the state of articles on behalf of a mutation, and journals it. */
async function writeStates(
  context: Context,
  writes: StateWrite[],
  cause: Pick<PushedMutation, "id" | "knownVersion" | "actedAt">,
  reason: string,
): Promise<void> {
  const { db, deviceId, session } = context;
  for (const { table, state, fields } of writes) {
    const serverVersion = await updateRow(db, table, state.id, fields);
    await record(
      db,
      { userId: session.userId, deviceId },
      {
        id: deterministicId(reason, cause.id, state.id),
        table,
        rowId: state.id,
        type: "update",
        fields,
        baseVersion: cause.knownVersion,
        knownVersion: cause.knownVersion,
        actedAt: cause.actedAt,
      },
      {
        status: "applied",
        writtenRowId: state.id,
        serverVersion,
        parentId: parentIdOf(table, state),
        reason,
      },
    );
    touch(context, table, state.id);
  }
}

/**
 * The moves of the dish of an article that the device had not received when
 * it wrote its state; none for any other row.
 */
async function lateJourney(
  context: Context,
  { table, knownVersion }: PushedMutation,
  state: Fields,
): Promise<Departure[]> {
  if (!isStateTable(table)) return [];
  // The ordinary gesture stops here: no move its device had not received.
  context.lastMove ??= await lastMoveVersion(context.db);
  if (context.lastMove <= knownVersion) return [];
  // A version set aside is sorted where it is.
  if (typeof state.conflictOf === "string") return [];
  return journeyOf(context.db, state, knownVersion, context.deviceId);
}

/**
 * How a dish that left without the device knowing came back where its
 * gesture is: judged against the real ones too. None if it is elsewhere.
 */
async function returnOf(
  { db }: Context,
  { table, rowId }: PushedMutation,
  journey: Departure[],
): Promise<Arrival | undefined> {
  const [first] = journey;
  if (first === undefined || !isStateTable(table)) return undefined;
  if (journey.at(-1)!.movedTo !== first.movedFrom) return undefined;
  const times = await timesBefore(db, table, rowId, first.serverVersion);
  return { journey, times };
}

/**
 * After a write in the state of an article: if its dish had left for another
 * meal without the device knowing, the gesture is written where the dish is
 * now (`moves.ts`).
 */
async function followMove(
  context: Context,
  mutation: PushedMutation,
  outcome: Outcome,
  journey: Departure[],
): Promise<Outcome> {
  const { db } = context;
  const { table, rowId } = mutation;
  const [first] = journey;
  if (first === undefined || !isStateTable(table)) return outcome;
  let state = (await lockRow(db, table, rowId))!;

  if (outcome.conflict?.kind === "edit") {
    // Set aside: that version goes, not the one in place.
    const seen = new Set([state.id]);
    const { knownVersion } = mutation;
    let move = await departureOf(db, state, knownVersion, context.deviceId);
    while (move !== undefined) {
      const [copyId] = await moveStateCopies(db, table, state, move.movedTo);
      const copy = copyId && (await lockRow(db, table, copyId));
      if (!copy || seen.has(copy.conflictOf!)) break;
      seen.add(copy.conflictOf!);
      state = (await lockRow(db, table, copy.conflictOf!))!;
      move = await departureOf(db, state, move.serverVersion, null);
    }
    return outcome;
  }

  const { movedTo } = journey.at(-1)!;
  if (movedTo === first.movedFrom) return outcome;
  const times = await timesBefore(db, table, rowId, first.serverVersion);
  const left = leavingGesture(table, state, mutation, times);
  const next = await carriedWrite(
    db,
    table,
    left.state,
    [left.write],
    movedTo,
    mutation,
  );
  if (next === undefined) return outcome;
  const there = await processMutation(context, next, {
    from: rowId,
    arrival: { journey, times },
  });
  touch(context, table, next.rowId);
  if (there.conflict?.kind !== "edit") return outcome;
  // Contested where the dish is now: the device learns it, so that what it
  // does next on the article continues the version set aside.
  return { ...outcome, status: "conflict", conflict: there.conflict };
}

/**
 * Errors that are the fault of the data sent (integrity constraint, invalid
 * value, a row no device could read): the mutation is rejected. Anything else
 * is a failure of the server, and fails the whole push.
 */
function dataErrorReason(error: unknown): string | undefined {
  if (error instanceof UnreadableRowError) {
    return `unreadable_row:${error.path}`;
  }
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
  received: PushedMutation,
  carried?: Carried,
): Promise<Outcome> {
  const { db } = context;
  const mutation = withClampedTimes(context, received);
  const author = {
    userId: context.session.userId,
    deviceId: context.deviceId,
  };
  let rejected: Outcome;
  await db.query("savepoint mutation");
  try {
    const outcome = await apply(context, mutation, carried);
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
    // Released too: a mutation may be processed inside another (`followMove`),
    // whose own rollback must not stop at the savepoint of this one.
    await db.query("rollback to savepoint mutation");
    await db.query("release savepoint mutation");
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
    await db.query("release savepoint mutation");
    // Not recordable either: it leaves no trace, and will be refused the
    // same way if it comes back.
    if (dataErrorReason(error) === undefined) throw error;
  }
  return rejected;
}

/**
 * After a dish came back to a meal: the marks of its articles that the move
 * brings with it (`marksToPutBack`). Each in a savepoint of its own: one that
 * cannot be written is left out, its article stays to buy, and neither the
 * move nor the rest of the push is undone. The log says which column.
 */
async function putMarksBack(
  context: Context,
  mutation: PushedMutation,
  movedTo: string,
): Promise<void> {
  const { db } = context;
  for (const mark of await marksToPutBack(db, mutation, movedTo)) {
    await db.query("savepoint mark");
    try {
      await writeStates(context, [mark], mutation, "still_bought");
    } catch (error) {
      if (dataErrorReason(error) === undefined) throw error;
      await db.query("rollback to savepoint mark");
      context.leftOut.add(
        error instanceof UnreadableRowError
          ? `${mark.table}.${error.path}`
          : mark.table,
      );
    }
    await db.query("release savepoint mark");
  }
}

/**
 * The dish was already in the meal it is moved to: the move wrote nothing
 * there. It counts as a write all the same: whoever takes the dish out of
 * that meal without knowing of the move would leave it in none.
 */
async function claimDestination(
  context: Context,
  mutation: PushedMutation,
  movedTo: string,
): Promise<void> {
  const { db, deviceId, session } = context;
  const { table } = mutation;
  const target = await lockRow(db, table, movedTo);
  if (target === undefined || target.deletedAt !== null) return;
  const move = { deviceId, actedAt: mutation.actedAt };
  // By any device: none is left out of the search.
  const writes = await concurrentWrites(db, movedTo, 0, null);
  if (writes.some((entry) => isWriteOfMove(entry, move))) return;
  // The same row, with a version that says it was wanted there again.
  const serverVersion = await updateRow(db, table, movedTo, {
    deletedAt: null,
  });
  await record(
    db,
    { userId: session.userId, deviceId },
    {
      ...mutation,
      id: deterministicId("moved-here", mutation.id, movedTo),
      rowId: movedTo,
      type: "update",
      fields: {},
    },
    {
      status: "applied",
      writtenRowId: movedTo,
      serverVersion,
      parentId: null,
    },
  );
  touch(context, table, movedTo);
}

/**
 * After a dish left a meal for another one: what the other devices did on
 * its articles, that the device that moved it had not received, is done
 * again on the row that takes over, in their name. The same outcome as when
 * those gestures arrive after the move (`followMove`). The versions set
 * aside on its articles go with it.
 */
async function carryLateWrites(
  context: Context,
  mutation: PushedMutation,
  movedTo: string,
  serverVersion: number | null,
): Promise<void> {
  const move: Move = {
    movedFrom: mutation.rowId,
    movedTo,
    deviceId: context.deviceId,
    actedAt: mutation.actedAt,
  };
  for (const late of await lateStateWrites(context.db, mutation, move)) {
    const outcome = await processMutation(
      {
        ...context,
        session: { ...context.session, userId: late.userId },
        deviceId: late.deviceId,
        // Copies of this device's own mutations, not of theirs.
        copies: new Map(),
      },
      late.mutation,
      {
        from: late.from,
        arrival:
          serverVersion === null
            ? undefined
            : {
                journey: [
                  {
                    ...move,
                    serverVersion,
                    knownVersion: mutation.knownVersion,
                  },
                ],
                times: late.times,
              },
      },
    );
    touch(context, late.mutation.table, late.mutation.rowId);
    if (outcome.conflict !== undefined) {
      touch(context, outcome.conflict.table, outcome.conflict.rowId);
    }
  }
  const { rowId } = mutation;
  for (const { table, ids } of await moveCopiesOfStates(
    context.db,
    rowId,
    movedTo,
  )) {
    for (const id of ids) touch(context, table, id);
  }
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
 * The largest fields of a mutation, as JSON in bytes. The largest a screen can
 * write take less than half of it (`http.pgtest.ts`).
 */
export const MAX_FIELDS_BYTES = 16 * 1024;

function isTooLarge({ fields }: PushedMutation): boolean {
  return Buffer.byteLength(JSON.stringify(fields)) > MAX_FIELDS_BYTES;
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
    mutations: input.mutations,
    now: input.now ?? new Date(),
    copies: new Map(),
    touched: new Map(),
    leftOut: new Set(),
  };
  const results: MutationResult[] = [];
  const aimed: RowRef[] = [];

  // The limit of a statement counts the wait for a lock: longer for this one,
  // which waits for the whole push of another device.
  await beginBounded(client, { statementTimeoutMs: PUSH_LOCK_TIMEOUT_MS });
  try {
    await client.query("select pg_advisory_xact_lock($1)", [SYNC_LOCK]);
    await limitStatements(client, STATEMENT_TIMEOUT_MS);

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
      if (isTooLarge(mutation)) {
        // Not kept in the journal either, like one that is not a mutation: it
        // will be refused the same way if it comes back.
        results.push({
          id: mutation.id,
          status: "rejected",
          reason: "fields_too_large",
        });
        aimed.push({ table: mutation.table, id: mutation.rowId });
        touch(context, mutation.table, mutation.rowId);
        continue;
      }
      const outcome = await processMutation(context, mutation);
      if (outcome.movedTo !== undefined) {
        // Moved in this very push: to be read again.
        context.lastMove = undefined;
        await claimDestination(context, mutation, outcome.movedTo);
        // Kept in its first meal by a conflict, the dish keeps there what
        // was done on its articles, as when it arrives after the move.
        if (outcome.status === "applied") {
          await carryLateWrites(
            context,
            mutation,
            outcome.movedTo,
            outcome.serverVersion,
          );
          await putMarksBack(context, mutation, outcome.movedTo);
        }
      }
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
    if (context.leftOut.size > 0) {
      note({ leftOut: [...context.leftOut].sort().join(",") });
    }
    return { results, rows: rows as Partial<Dataset>, missing };
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}
