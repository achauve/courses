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
 * that row is then written where the dish is now, in the name of its author,
 * under the same rules, and not in the meals it only went through:
 *
 *   - it arrives after the move: as soon as it is applied (`journeyOf`);
 *   - it arrived before: when the move arrives (`lateStateWrites`).
 *
 * A dish that moves arrives in the state it left with. What the other row
 * held before, from an earlier stay of the dish, is no gesture on it, and
 * the times a device gave to what it copied over it are not those of the
 * gestures: a gesture that follows is judged against the real ones
 * (`gesturesAtArrival`).
 *
 * A version set aside on the first row follows too (`moveStateCopies`).
 *
 * The first meal keeps the state rows of the dish. Planned there again, the
 * dish is another one, and what was bought left with the first: its articles
 * are to buy again (`marksToTakeOff`, ticket #198).
 *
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
  isToBuyAgainSince,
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
 * The moves of the dish of a state row, one after the other, after a
 * version. The dish the author of a gesture saw is the one that left first:
 * another one may be there since, planned again or moved in its turn. None
 * if it did not leave. `deviceId`: the device whose gesture it is, null for
 * a gesture already carried by a move. If it put the dish there again itself
 * since, its gesture is about that one, whatever left before.
 */
export async function journeyOf(
  db: Db,
  state: Fields,
  after: number,
  deviceId: string | null,
): Promise<Departure[]> {
  const mealDishId = state.mealDishId;
  if (typeof mealDishId !== "string") return [];
  if ((await lockRow(db, "mealDishes", mealDishId)) === undefined) return [];
  const placed =
    deviceId === null ? 0 : await lastPlacedBy(db, mealDishId, deviceId);
  const journey: Departure[] = [];
  let move = await findDeparture(db, mealDishId, Math.max(after, placed));
  // Versions only grow along the moves: this ends.
  while (move !== undefined) {
    journey.push(move);
    move = await findDeparture(db, move.movedTo, move.serverVersion);
  }
  return journey;
}

/**
 * The last departure of a dish from the meal of a state row; undefined if it
 * is there, or never left.
 */
export async function departureOf(
  db: Db,
  state: ServerRow,
  after: number,
  deviceId: string | null,
): Promise<Departure | undefined> {
  const journey = await journeyOf(db, state, after, deviceId);
  const back = journey.findLastIndex(
    (move) => move.movedTo === state.mealDishId,
  );
  return journey[back + 1];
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
 * A gesture on the state of a dish that left, and what to carry of it: the
 * gesture itself, except where another one, later than it, was already there
 * when the dish left (`before`). Not what the state row shows: the dish may
 * have been planned there again since, or have come back and left again.
 */
export function leavingGesture(
  table: StateTable,
  state: ServerRow,
  mutation: PushedMutation,
  before: Fields,
): { state: ServerRow; write: PushedMutation } {
  const fields: Fields = {};
  const left: Fields = {};
  for (const [name, value] of Object.entries(mutation.fields)) {
    const time = gestureTimeOf(table, name);
    // Its own store: settled there, the row holds it whole.
    if (time === undefined) {
      fields[name] = value;
      continue;
    }
    // Without a time of its own, it was made when the mutation was; with
    // none, it is the state the row starts in.
    const madeAt = Object.hasOwn(mutation.fields, time)
      ? mutation.fields[time]
      : mutation.actedAt;
    if (typeof madeAt !== "string") continue;
    const latest = before[time];
    if (typeof latest === "string" && Date.parse(latest) > Date.parse(madeAt)) {
      continue;
    }
    fields[name] = left[name] = value;
    fields[time] = left[time] = madeAt;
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
  };
}

/** When each gesture of a state was last made, before a version. */
export async function timesBefore(
  db: Db,
  table: StateTable,
  rowId: string,
  version: number,
): Promise<Fields> {
  const before = (await concurrentWrites(db, rowId, 0, null)).filter(
    (entry) => entry.serverVersion < version,
  );
  return Object.fromEntries(
    gestureTimeColumns(table).map((time) => [
      time,
      before.findLast((entry) => Object.hasOwn(entry.fields, time))?.fields[
        time
      ] ?? null,
    ]),
  );
}

/** How a dish came where a write finds it. */
export interface Arrival {
  /** Its moves, the last one to the meal where it is. */
  journey: Departure[];
  /** When each gesture was last made before the first of them. */
  times: Fields;
}

/**
 * The gestures of a dish that moved, for its state in the meal where it is:
 * `since`, those made since it left, in each meal while it was there, by
 * whoever, each with its columns, by its time column; and when the others
 * were made before (`times`). Neither an earlier stay of the dish nor what a
 * move copied counts. Undefined when the state is not that of this dish
 * alone: a move found the same one there already, or brought it after.
 */
export async function gesturesAtArrival(
  db: Db,
  table: StateTable,
  state: Fields,
  { journey, times }: Arrival,
): Promise<{ since: Record<string, Fields>; times: Fields } | undefined> {
  const since: Record<string, Fields> = {};
  for (const [index, move] of journey.entries()) {
    if (!(await isPlacedByMove(db, move))) return undefined;
    const until = journey[index + 1]?.serverVersion ?? Infinity;
    const into = await movesInto(db, move.movedTo);
    // Another one was brought there before the dish left it, or since: what
    // follows may be that one, moved in its turn.
    const isShared = into.some(({ serverVersion }) =>
      serverVersion === null
        ? until === Infinity
        : serverVersion > move.serverVersion && serverVersion < until,
    );
    if (isShared) return undefined;
    const rowId = stateIdIn(table, state, move.movedTo);
    // The journal keeps what changed: a gesture that only changed its time, or
    // only its value, has the other from the writes before.
    const row: Fields = {};
    for (const entry of await concurrentWrites(db, rowId, 0, null)) {
      Object.assign(row, entry.fields);
      const { serverVersion, deviceId } = entry;
      // Another device may have done something there that the one that moved
      // the dish had not received: a gesture on this very dish.
      const isThere =
        serverVersion > move.serverVersion ||
        (deviceId !== move.deviceId && serverVersion > move.knownVersion);
      if (!isThere || serverVersion > until) continue;
      if (into.some((other) => isWriteOfMove(entry, other))) continue;
      for (const time of gestureTimeColumns(table)) {
        const group = Object.keys(untouchedGroup(table, time));
        const madeAt = row[time];
        if (typeof madeAt !== "string") continue;
        if (!group.some((name) => Object.hasOwn(entry.fields, name))) continue;
        const latest = since[time]?.[time] as string | undefined;
        if (latest !== undefined && Date.parse(madeAt) < Date.parse(latest)) {
          continue;
        }
        since[time] = Object.fromEntries(
          group.map((name) => [name, row[name] ?? null]),
        );
      }
    }
  }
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

/** A write of the server on the state of an article. */
export interface StateWrite {
  table: StateTable;
  state: ServerRow;
  fields: Fields;
}

/**
 * For a dish planned again in a meal it had left by a move (ticket #198):
 * the marks of its articles, bought, « pas urgent » or taken out of the
 * list, to take off. No time is made up: as if nobody had made them, so that
 * any gesture counts after. What another device did that the one that plans
 * the dish had not received stays, as when it arrives after. The store
 * chosen stays too.
 */
export async function marksToTakeOff(
  db: Db,
  mealDishId: string,
  knownVersion: number,
  deviceId: string,
): Promise<StateWrite[]> {
  const found: StateWrite[] = [];
  for (const table of STATE_TABLES) {
    for (const state of await stateRowsOf(db, table, mealDishId)) {
      const writes = await concurrentWrites(db, state.id, 0, null);
      const fields: Fields = {};
      for (const time of gestureTimeColumns(table)) {
        const untouched = untouchedGroup(table, time);
        const group = Object.keys(untouched);
        if (!group.some((name) => state[name] === true)) continue;
        let left = untouched;
        // The journal keeps what changed: the rest is in the writes before.
        const row: Fields = {};
        for (const entry of writes) {
          Object.assign(row, entry.fields);
          if (entry.deviceId === deviceId) continue;
          if (entry.serverVersion <= knownVersion) continue;
          if (!group.some((name) => Object.hasOwn(entry.fields, name))) {
            continue;
          }
          left = Object.fromEntries(
            group.map((name) => [name, row[name] ?? untouched[name]]),
          );
        }
        Object.assign(fields, left);
      }
      if (Object.keys(fields).length > 0) found.push({ table, state, fields });
    }
  }
  return found;
}

/**
 * For a dish that a move brings to a meal where it had been planned again
 * without the device seeing its articles to buy (« Annuler » of the move):
 * the device wrote nothing for a mark it saw there already. The gestures of
 * the dish that comes, where the meal has none or an older one: the latest
 * of each article, as on the device (`mergeState`).
 */
export async function marksToPutBack(
  db: Db,
  { rowId, knownVersion }: PushedMutation,
  movedTo: string,
): Promise<StateWrite[]> {
  const found: StateWrite[] = [];
  for (const table of STATE_TABLES) {
    for (const source of await stateRowsOf(db, table, rowId)) {
      const id = stateIdIn(table, source, movedTo);
      const state = await lockRow(db, table, id);
      if (state === undefined) continue;
      if (!(await isToBuyAgainSince(db, id, knownVersion))) continue;
      const fields: Fields = {};
      for (const time of gestureTimeColumns(table)) {
        const theirs = source[time];
        const latest = state[time];
        if (typeof theirs !== "string") continue;
        if (
          typeof latest === "string" &&
          Date.parse(latest) >= Date.parse(theirs)
        ) {
          continue;
        }
        for (const name of Object.keys(untouchedGroup(table, time))) {
          fields[name] = source[name];
        }
      }
      if (Object.keys(fields).length > 0) found.push({ table, state, fields });
    }
  }
  return found;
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
