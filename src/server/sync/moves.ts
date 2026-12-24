/**
 * A dish moved to another meal (ticket #180).
 *
 * Its row is deleted from the first meal and created in the other, since its
 * identifier derives from the meal, and the device that moves it writes the
 * state of its articles in the shopping list on the new row. What another
 * device does meanwhile on those articles still aims at the first row, which
 * nobody sees any more: an article bought would be to buy again. The deletion
 * says where the dish went (`movedTo`), so that such a gesture follows it.
 *
 * Whichever arrives first, the gesture is settled on the row it aims at,
 * under the rules of `push.ts`, against what was done there; what it left on
 * that row is then written on the row that takes over, in the name of its
 * author, under the same rules:
 *
 *   - it arrives after the move: as soon as it is applied (`departureOf`);
 *   - it arrived before: when the move arrives (`lateStateWrites`).
 *
 * A dish that moves arrives in the state it left with. What the other row
 * held before, from an earlier stay of the dish, is no gesture on it, and
 * the times a device gave to what it copied over it are not those of the
 * gestures: a gesture that follows is judged against the real ones
 * (`gesturesAtArrival`).
 *
 * A version set aside on the first row follows too (`moveStateCopies`).
 * Without `movedTo`, nothing here applies.
 */
import {
  deterministicId,
  plannedShoppingItemId,
  shoppingDishId,
} from "@/lib/model/ids";
import {
  TABLES,
  gestureTimeColumns,
  gestureTimeOf,
  isStartState,
  startStateColumns,
  type TableName,
} from "@/lib/model/tables";
import type { PushedMutation } from "@/lib/sync/protocol";

import {
  concurrentWrites,
  findDeparture,
  isPlacedByMove,
  lastPlacedBy,
  movesInto,
  type Departure,
  type JournalEntry,
  type Move,
} from "./journal";
import {
  liveCopies,
  lockRow,
  stateRowsOf,
  updateRow,
  type Db,
  type ServerRow,
} from "./rows";

type Fields = Record<string, unknown>;

/** The tables that hold the state of a planned dish in the shopping list. */
const STATE_TABLES = ["shoppingItems", "shoppingDishes"] as const;

type StateTable = (typeof STATE_TABLES)[number];

export const isStateTable = (table: TableName): table is StateTable =>
  (STATE_TABLES as readonly TableName[]).includes(table);

/** Whether a row is that of the same dish in another meal. */
export function isSameDishElsewhere(
  from: ServerRow,
  to: ServerRow | undefined,
): boolean {
  return (
    to !== undefined &&
    to.id !== from.id &&
    to.dishId === from.dishId &&
    to.conflictOf === null
  );
}

/**
 * Whether a write of the journal belongs to the move itself: one gesture
 * gives one time to all its mutations.
 */
export function isWriteOfMove(
  entry: JournalEntry,
  move: Pick<Move, "deviceId" | "actedAt">,
): boolean {
  return (
    entry.deviceId === move.deviceId &&
    Date.parse(entry.actedAt) === Date.parse(move.actedAt)
  );
}

/** The state row of the same article for another row of its dish. */
function stateIdIn(table: StateTable, state: Fields, mealDishId: string) {
  return table === "shoppingDishes"
    ? shoppingDishId(mealDishId)
    : plannedShoppingItemId(mealDishId, state.dishIngredientId as string);
}

/** Every business field of a state row, for another row of its dish. */
function stateFieldsIn(
  table: StateTable,
  state: Fields,
  mealDishId: string,
): Fields {
  return {
    ...Object.fromEntries(
      Object.keys(TABLES[table].columns).map((name) => [name, state[name]]),
    ),
    mealDishId,
  };
}

/**
 * The move that took the dish of a state row to another meal, after a
 * version. The dish the author of a gesture saw is the one that left first:
 * another one may be there since, planned again or moved in its turn. A dish
 * that came back by moves is followed from its last departure; none if it is
 * there. `deviceId`: the device whose gesture it is, null for a gesture
 * already carried by a move. If it put the dish there again itself since, its
 * gesture is about that one, whatever left before.
 */
export async function departureOf(
  db: Db,
  state: ServerRow,
  after: number,
  deviceId: string | null,
): Promise<Departure | undefined> {
  const mealDishId = state.mealDishId;
  if (typeof mealDishId !== "string") return undefined;
  const row = await lockRow(db, "mealDishes", mealDishId);
  if (row === undefined) return undefined;
  const placed =
    deviceId === null ? 0 : await lastPlacedBy(db, mealDishId, deviceId);
  let departure = await findDeparture(db, mealDishId, Math.max(after, placed));
  // Versions only grow along the moves: this ends.
  let move = departure;
  while (move !== undefined) {
    const { movedTo, serverVersion } = move;
    move = await findDeparture(db, movedTo, serverVersion);
    if (move?.movedTo !== mealDishId) continue;
    departure = await findDeparture(db, mealDishId, move.serverVersion);
    move = departure;
  }
  return (
    departure && {
      ...departure,
      isLast: departure.isLast && row.deletedAt !== null,
    }
  );
}

/** The columns of one gesture as they are when nobody made it. */
export function untouchedGroup(table: StateTable, time: string): Fields {
  return Object.fromEntries(
    Object.keys(TABLES[table].columns)
      .filter((name) => gestureTimeOf(table, name) === time)
      .map((name) => [name, name === "checked" ? false : null]),
  );
}

/**
 * A gesture on the state of a dish that left, and what to carry of it. Most
 * often the state row says it: what the gesture left there. Not when the
 * dish was planned there again since: the row is that of the new one, and
 * the gesture itself goes, except where another one, later than it, was
 * already there when the dish left. `times`: when each gesture of the dish
 * was last made there, before it left.
 */
export async function leavingGesture(
  db: Db,
  table: StateTable,
  state: ServerRow,
  mutation: PushedMutation,
  departure: Departure,
): Promise<{ state: ServerRow; write: PushedMutation; times: Fields }> {
  if (departure.isLast) return { state, write: mutation, times: state };
  const before = (await concurrentWrites(db, state.id, 0, null)).filter(
    (entry) => entry.serverVersion < departure.serverVersion,
  );
  const fields: Fields = {};
  const left: Fields = {};
  for (const [name, value] of Object.entries(mutation.fields)) {
    const time = gestureTimeOf(table, name);
    // Its own store: settled there, the row holds it whole.
    if (time === undefined) {
      fields[name] = value;
      continue;
    }
    const madeAt = mutation.fields[time];
    if (typeof madeAt !== "string") continue;
    const isBeaten = before.some(
      (entry) =>
        typeof entry.fields[time] === "string" &&
        Date.parse(entry.fields[time]) > Date.parse(madeAt),
    );
    if (!isBeaten) fields[name] = left[name] = value;
  }
  const times: Fields = {};
  for (const time of gestureTimeColumns(table)) {
    const last = before.findLast((entry) => Object.hasOwn(entry.fields, time));
    times[time] = left[time] ?? last?.fields[time] ?? null;
  }
  const untouched = Object.assign(
    {},
    ...gestureTimeColumns(table).map((time) => untouchedGroup(table, time)),
  ) as Fields;
  const chosen = startStateColumns(table).some((name) =>
    Object.hasOwn(fields, name),
  );
  const store = chosen ? {} : (TABLES[table].startState as Fields);
  return {
    state: { ...state, ...untouched, ...store, ...left },
    write: { ...mutation, fields },
    times,
  };
}

/** A move that carries a write, and when each gesture was made before it. */
export interface Arrival {
  move: Omit<Departure, "isLast">;
  times: Fields;
}

/**
 * The gestures of a dish that moved, for its state in the meal where it
 * arrived: `since`, those made since the move, there or in a meal it went
 * through, by whoever, each with its columns, by its time column; and when
 * the others were made before it (`times`). Neither an earlier stay of the
 * dish nor what a move copied counts. Undefined when the move found the dish
 * there already: the state is that of this one.
 */
export async function gesturesAtArrival(
  db: Db,
  table: StateTable,
  state: Fields,
  { move, times }: Arrival,
): Promise<{ since: Record<string, Fields>; times: Fields } | undefined> {
  if (!(await isPlacedByMove(db, move))) return undefined;
  const since: Record<string, Fields> = {};
  const visited = new Set([move.movedFrom]);
  const visit = async (
    mealDishId: string,
    until: number,
    isSince: (entry: JournalEntry) => boolean,
  ): Promise<void> => {
    visited.add(mealDishId);
    const moves = await movesInto(db, mealDishId);
    const rowId = stateIdIn(table, state, mealDishId);
    // The journal keeps what changed: a gesture that only changed its time
    // has its value from the writes before.
    const row: Fields = {};
    for (const entry of await concurrentWrites(db, rowId, 0, null)) {
      Object.assign(row, entry.fields);
      if (entry.serverVersion >= until || !isSince(entry)) continue;
      if (moves.some((into) => isWriteOfMove(entry, into))) continue;
      for (const time of gestureTimeColumns(table)) {
        const madeAt = entry.fields[time];
        if (typeof madeAt !== "string") continue;
        const latest = since[time]?.[time] as string | undefined;
        if (latest !== undefined && Date.parse(madeAt) < Date.parse(latest)) {
          continue;
        }
        const group = Object.keys(untouchedGroup(table, time));
        since[time] = Object.fromEntries(
          group.map((name) => [name, row[name] ?? null]),
        );
      }
    }
    for (const { movedFrom, serverVersion } of moves) {
      if (serverVersion === null || visited.has(movedFrom)) continue;
      if (serverVersion <= move.serverVersion || serverVersion >= until) {
        continue;
      }
      await visit(
        movedFrom,
        serverVersion,
        (entry) => entry.serverVersion > move.serverVersion,
      );
    }
  };
  // Another device may have done something there that the one that moved the
  // dish had not received: a gesture on this very dish.
  await visit(
    state.mealDishId as string,
    Number.POSITIVE_INFINITY,
    (entry) =>
      entry.serverVersion > move.serverVersion ||
      (entry.deviceId !== move.deviceId &&
        entry.serverVersion > move.knownVersion),
  );
  return { since, times };
}

/**
 * Attaches the versions of a state set aside in a conflict to the row that
 * takes over: sorting them on the row the dish left would change nothing in
 * the list. Not journalled: it is no gesture, and must not contest that of
 * whoever sorts them meanwhile. Returns the rows written.
 */
export async function moveStateCopies(
  db: Db,
  table: StateTable,
  state: ServerRow,
  movedTo: string,
): Promise<string[]> {
  const copies = await liveCopies(db, table, state.id);
  if (copies.length === 0) return [];
  const conflictOf = stateIdIn(table, state, movedTo);
  if ((await lockRow(db, table, conflictOf)) === undefined) return [];
  for (const copy of copies) {
    await updateRow(db, table, copy.id, { conflictOf, mealDishId: movedTo });
  }
  return copies.map((copy) => copy.id);
}

/**
 * What other devices did on an article of a dish that moved, above what a
 * device knew: the writes of its state in the meal where the dish is, and in
 * those it came from. What a move carried from one to the other is left out:
 * the gesture is where it was made. `settled`: the rows the write went
 * through, where it was judged against their own gestures already.
 */
export async function gesturesOnState(
  db: Db,
  table: StateTable,
  state: ServerRow,
  knownVersion: number,
  deviceId: string,
  settled: ReadonlySet<string>,
): Promise<JournalEntry[]> {
  const gestures: JournalEntry[] = [];
  const meals = new Set([state.mealDishId as string]);
  // A set gives what is added to it while it is read.
  for (const mealDishId of meals) {
    const moves = await movesInto(db, mealDishId);
    for (const move of moves) meals.add(move.movedFrom);
    const rowId = stateIdIn(table, state, mealDishId);
    if (settled.has(rowId)) continue;
    const writes = await concurrentWrites(db, rowId, knownVersion, deviceId);
    gestures.push(
      ...writes.filter(
        (entry) => !moves.some((move) => isWriteOfMove(entry, move)),
      ),
    );
  }
  return gestures;
}

/** What these writes set in a state row: whole groups, as they are now. */
function writtenFields(
  table: StateTable,
  state: ServerRow,
  writes: Pick<PushedMutation, "type" | "fields">[],
): Fields {
  const wrote = (names: string[]) =>
    writes.some((entry) =>
      names.some((name) => Object.hasOwn(entry.fields, name)),
    );
  const names: string[] = [];
  for (const time of gestureTimeColumns(table)) {
    const group = Object.keys(TABLES[table].columns).filter(
      (name) => gestureTimeOf(table, name) === time,
    );
    if (state[time] !== null && wrote(group)) names.push(...group);
  }
  // A creation in the start state chose no store (ticket #148).
  const start = startStateColumns(table);
  const chosen = writes.some(
    (entry) =>
      start.some((name) => Object.hasOwn(entry.fields, name)) &&
      !(entry.type === "create" && isStartState(table, entry.fields)),
  );
  if (chosen) names.push(...start);
  return Object.fromEntries(names.map((name) => [name, state[name]]));
}

/**
 * What `writes` left on a state row, as a mutation of the row that takes
 * over; undefined when they left nothing. `cause`: the mutation that makes
 * it necessary, which gives it its identifier.
 */
export async function carriedWrite(
  db: Db,
  table: StateTable,
  state: ServerRow,
  writes: Pick<PushedMutation, "type" | "fields">[],
  movedTo: string,
  cause: Pick<PushedMutation, "id" | "knownVersion" | "actedAt">,
): Promise<PushedMutation | undefined> {
  const fields = writtenFields(table, state, writes);
  if (Object.keys(fields).length === 0) return undefined;
  const rowId = stateIdIn(table, state, movedTo);
  const exists = (await lockRow(db, table, rowId)) !== undefined;
  return {
    id: deterministicId("moved-state", cause.id, rowId),
    table,
    rowId,
    type: exists ? "update" : "create",
    fields: exists ? fields : stateFieldsIn(table, state, movedTo),
    // Its author knew nothing of the row that takes over beyond what it had
    // received.
    baseVersion: cause.knownVersion,
    knownVersion: cause.knownVersion,
    actedAt: cause.actedAt,
  };
}

export interface LateWrite {
  mutation: PushedMutation;
  /** When each gesture was last made on the row it was written on. */
  times: Fields;
  /** The state row it was written on. */
  from: string;
  userId: string;
  deviceId: string;
}

/**
 * What the other devices did on the articles of a dish that `deletion` moves
 * away, and that its device had not received: one mutation per article, for
 * the row that takes over, in the name of the last of them.
 */
export async function lateStateWrites(
  db: Db,
  deletion: PushedMutation,
  move: Move,
): Promise<LateWrite[]> {
  const late: LateWrite[] = [];
  for (const table of STATE_TABLES) {
    for (const state of await stateRowsOf(db, table, deletion.rowId)) {
      const writes = (
        await concurrentWrites(
          db,
          state.id,
          deletion.knownVersion,
          move.deviceId,
        )
      ).filter((entry) => entry.type !== "delete");
      const last = writes.at(-1);
      if (last === undefined) continue;
      const mutation = await carriedWrite(
        db,
        table,
        state,
        writes,
        move.movedTo,
        {
          id: deletion.id,
          knownVersion: deletion.knownVersion,
          actedAt: last.actedAt,
        },
      );
      if (mutation === undefined) continue;
      late.push({
        mutation,
        times: state,
        from: state.id,
        userId: last.userId,
        deviceId: last.deviceId,
      });
    }
  }
  return late;
}

/** Attaches every version set aside on the articles of a dish that moves. */
export async function moveCopiesOfStates(
  db: Db,
  mealDishId: string,
  movedTo: string,
): Promise<{ table: StateTable; ids: string[] }[]> {
  const moved: { table: StateTable; ids: string[] }[] = [];
  for (const table of STATE_TABLES) {
    for (const state of await stateRowsOf(db, table, mealDishId)) {
      const ids = await moveStateCopies(db, table, state, movedTo);
      moved.push({ table, ids });
    }
  }
  return moved;
}
