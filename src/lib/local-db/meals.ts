/**
 * Moving a meal to another slot of the week, or swapping two meals (ticket
 * #180).
 *
 * The identifier of a dish in a meal derives from the meal, so a dish does
 * not change meal: its row is created (or brought back) in the other one,
 * with the state of its articles in the shopping list, then deleted from the
 * first. The deletion names the row that takes over (`movedTo`), for the
 * server to make follow what another device does meanwhile (`docs/sync.md`).
 * A free text and the note of a meal (ticket #179) keep their row, and only
 * their day and slot change.
 *
 * The first meal keeps its state rows as they are: « Annuler » brings its
 * dishes back on them, and writes only what was done since.
 */
import {
  mealDishId,
  plannedShoppingItemId,
  shoppingDishId,
} from "@/lib/model/ids";
import { shownDishOf, type ShownDish } from "@/lib/model/merged-dishes";
import type {
  Fields,
  MealDish,
  MealNote,
  MealRemark,
  Rows,
} from "@/lib/model/schema";
import {
  STATE_GESTURES as GESTURES,
  isNotUrgent,
  isRemoved,
} from "@/lib/model/shopping-list";

import type { MealRef } from "./store";
import type { WriteContext } from "./write";

/** What a move wrote: what « Annuler » takes back. */
export interface MealMove {
  from: MealRef;
  to: MealRef;
  /** The other meal was not empty, and took the place of this one. */
  swapped: boolean;
  dishes: { dishId: string; from: MealRef; to: MealRef }[];
  notes: { id: string; from: MealRef; to: MealRef }[];
  /** The notes of the two meals (`mealRemarks`). */
  remarks: { id: string; from: MealRef; to: MealRef }[];
}

/** The tables whose rows change meal, each with its part of a move. */
const TEXT_TABLES = [
  ["mealNotes", "notes"],
  ["mealRemarks", "remarks"],
] as const;

type StateTable = "shoppingItems" | "shoppingDishes";
type StateRow = Rows[StateTable];
/** The columns of a state, the same in the two tables that hold one. */
type State = Pick<
  StateRow,
  | "storeId"
  | "storeOverridden"
  | "checked"
  | "checkedAt"
  | "notUrgent"
  | "notUrgentAt"
  | "removed"
  | "removedAt"
>;

/** The state of an article nobody touched. */
const UNTOUCHED: State = {
  storeId: null,
  storeOverridden: false,
  checked: false,
  checkedAt: null,
  notUrgent: null,
  notUrgentAt: null,
  removed: null,
  removedAt: null,
};

const isLive = (row: { deletedAt: string | null }) => row.deletedAt === null;

const sameMeal = (left: MealRef, right: MealRef) =>
  left.date === right.date && left.slot === right.slot;

const mealOf = ({ date, slot }: MealRef): MealRef => ({ date, slot });

const stateOf = (row: StateRow | undefined): State =>
  row === undefined || !isLive(row) ? UNTOUCHED : row;

const timeOf = (time: string | null) =>
  time === null ? null : Date.parse(time);

/** Whether two states show the same in the list, and hold the same marks. */
function sameState(left: State, right: State): boolean {
  return (
    left.storeId === right.storeId &&
    left.storeOverridden === right.storeOverridden &&
    GESTURES.every(
      ([mark]) => (left[mark] ?? false) === (right[mark] ?? false),
    ) &&
    isNotUrgent(left) === isNotUrgent(right) &&
    isRemoved(left) === isRemoved(right)
  );
}

/**
 * What to write over `target` for it to show `source`. The gestures keep
 * their own time, so that a later one made on another device still wins.
 * The server keeps a later gesture the target holds: if that changes what
 * shows, the gestures take new times, just after those of the target and in
 * the same order, since that order is what tells a mark that still counts.
 * No later than needed: a purchase the other made since must still win.
 */
function overwriting(source: State, target: State) {
  const state: State = { ...UNTOUCHED, ...pickState(source) };
  const kept = { ...state };
  for (const [mark, at] of GESTURES) {
    const theirs = timeOf(target[at]);
    if (theirs === null || theirs <= (timeOf(source[at]) ?? 0)) continue;
    Object.assign(kept, { [mark]: target[mark], [at]: target[at] });
  }
  if (sameState(kept, source)) return kept;

  const times = [...new Set(GESTURES.map(([, at]) => timeOf(source[at]) ?? 0))];
  times.sort((a, b) => a - b);
  const renewedTimes = new Map<number, number>();
  let earliest = Math.max(
    ...GESTURES.map(([, at]) => (timeOf(target[at]) ?? 0) + 1),
  );
  for (const time of times) {
    const renewed = Math.max(time, earliest);
    renewedTimes.set(time, renewed);
    earliest = renewed + 1;
  }
  const renewed = Object.fromEntries(
    GESTURES.flatMap(([mark, at]) => [
      [mark, source[mark] ?? false],
      [at, new Date(renewedTimes.get(timeOf(source[at]) ?? 0)!).toISOString()],
    ]),
  );
  return { ...state, ...renewed };
}

function pickState(row: State): State {
  return Object.fromEntries(
    Object.keys(UNTOUCHED).map((name) => [name, row[name as keyof State]]),
  ) as unknown as State;
}

/** Gives the articles of `to`, a row of a dish, the state they have in `from`. */
async function carryState(
  tx: WriteContext,
  from: string,
  to: string,
): Promise<void> {
  const planned = async (id: string) =>
    (await tx.where("shoppingItems", "mealDishId", id)).filter(
      (row) => row.kind === "planned" && row.conflictOf === null,
    );
  const sources = await planned(from);
  const ingredients = new Set(
    [...sources, ...(await planned(to))].map((row) => row.dishIngredientId!),
  );
  for (const dishIngredientId of ingredients) {
    const source = sources.find(
      (row) => row.dishIngredientId === dishIngredientId,
    );
    const id = plannedShoppingItemId(to, dishIngredientId);
    const target = await tx.get("shoppingItems", id);
    const state = stateToWrite(stateOf(source), target);
    if (state === undefined) continue;
    if (target === undefined) {
      await tx.create("shoppingItems", id, {
        kind: "planned",
        label: null,
        mealDishId: to,
        dishIngredientId,
        ...state,
      } satisfies Fields["shoppingItems"]);
    } else {
      await tx.update("shoppingItems", id, { ...state, deletedAt: null });
    }
  }

  const id = shoppingDishId(to);
  const source = await tx.get("shoppingDishes", shoppingDishId(from));
  const target = await tx.get("shoppingDishes", id);
  const state = stateToWrite(stateOf(source), target);
  if (state === undefined) return;
  if (target === undefined) {
    await tx.create("shoppingDishes", id, { mealDishId: to, ...state });
  } else {
    await tx.update("shoppingDishes", id, { ...state, deletedAt: null });
  }
}

/**
 * Gives the articles of `to`, a dish planned with a state of its own, the
 * later gestures made on them in `from`: what the server does with those it
 * receives after (`followMove`). The store stays that of `to`.
 */
async function mergeState(
  tx: WriteContext,
  from: string,
  to: string,
): Promise<void> {
  const laterThan = (source: StateRow, target: StateRow | undefined) =>
    Object.fromEntries(
      GESTURES.filter(
        ([, at]) =>
          (timeOf(source[at]) ?? 0) > (timeOf(stateOf(target)[at]) ?? 0),
      ).flatMap(([mark, at]) => [
        [mark, source[mark]],
        [at, source[at]],
      ]),
    ) as Partial<State>;

  for (const source of await tx.where("shoppingItems", "mealDishId", from)) {
    const { kind, dishIngredientId } = source;
    if (kind !== "planned" || !isLive(source) || source.conflictOf !== null) {
      continue;
    }
    const id = plannedShoppingItemId(to, dishIngredientId!);
    const target = await tx.get("shoppingItems", id);
    const later = laterThan(source, target);
    if (Object.keys(later).length === 0) continue;
    if (target === undefined) {
      await tx.create("shoppingItems", id, {
        kind: "planned",
        label: null,
        mealDishId: to,
        dishIngredientId,
        ...UNTOUCHED,
        ...later,
      } satisfies Fields["shoppingItems"]);
    } else {
      await tx.update("shoppingItems", id, { ...later, deletedAt: null });
    }
  }

  const source = await tx.get("shoppingDishes", shoppingDishId(from));
  if (source === undefined || !isLive(source)) return;
  const id = shoppingDishId(to);
  const target = await tx.get("shoppingDishes", id);
  const later = laterThan(source, target);
  if (Object.keys(later).length === 0) return;
  if (target === undefined) {
    await tx.create("shoppingDishes", id, {
      mealDishId: to,
      ...UNTOUCHED,
      ...later,
    });
  } else {
    await tx.update("shoppingDishes", id, { ...later, deletedAt: null });
  }
}

/**
 * Undefined when there is nothing to write: the target already shows the
 * source, and holds no older gesture than it. An older one would let a
 * gesture the other device made in between win over the later one.
 */
function stateToWrite(
  source: State,
  target: StateRow | undefined,
): State | undefined {
  const shown = stateOf(target);
  const isLater = GESTURES.some(
    ([, at]) => (timeOf(source[at]) ?? 0) > (timeOf(shown[at]) ?? 0),
  );
  if (sameState(source, shown) && !isLater) return undefined;
  return target === undefined ? pickState(source) : overwriting(source, target);
}

/** Puts a dish in a meal, whether it was there before or not. */
async function placeDish(
  tx: WriteContext,
  { date, slot }: MealRef,
  dishId: string,
): Promise<string> {
  const id = mealDishId(date, slot, dishId);
  const current = await tx.get("mealDishes", id);
  if (current === undefined) {
    await tx.create("mealDishes", id, { date, slot, dishId });
  } else if (!isLive(current)) {
    await tx.update("mealDishes", id, { deletedAt: null });
  }
  return id;
}

/** The rows of a meal that show a dish, deleted ones included. */
async function rowsShowing(
  tx: WriteContext,
  { date, slot }: MealRef,
  dishId: string,
  shownDish: ShownDish,
): Promise<MealDish[]> {
  return (await tx.where("mealDishes", "date", date)).filter(
    (row) =>
      row.slot === slot &&
      row.conflictOf === null &&
      shownDish(row.dishId) === dishId,
  );
}

/**
 * Adds a dish to a meal that does not show it yet. Taken out before, it
 * comes back with the state of its articles; so does the row of a dish
 * merged into it (ticket #275), if it was taken out since the merge: before,
 * it was another dish that left.
 */
export async function addDishToMeal(
  tx: WriteContext,
  meal: MealRef,
  dishId: string,
): Promise<void> {
  const dishes = await tx.all("dishes");
  const shownDish = shownDishOf(dishes);
  const wanted = shownDish(dishId);
  const rows = await rowsShowing(tx, meal, wanted, shownDish);
  if (rows.some(isLive)) return;
  const mergedAt = new Map(dishes.map((dish) => [dish.id, dish.deletedAt]));
  const removedAt = (row: MealDish) => timeOf(row.deletedAt) ?? 0;
  const last = rows
    .filter(
      (row) =>
        row.dishId === wanted ||
        removedAt(row) > (timeOf(mergedAt.get(row.dishId) ?? null) ?? 0),
    )
    .sort(
      (a, b) =>
        removedAt(b) - removedAt(a) ||
        Number(b.dishId === wanted) - Number(a.dishId === wanted),
    )[0];
  await placeDish(tx, meal, last?.dishId ?? wanted);
}

/**
 * Takes a dish out of a meal: every row that shows it, or one merged into it
 * would show in its place.
 */
export async function removeDishFromMeal(
  tx: WriteContext,
  meal: MealRef,
  dishId: string,
): Promise<void> {
  const shownDish = shownDishOf(await tx.all("dishes"));
  const rows = await rowsShowing(tx, meal, shownDish(dishId), shownDish);
  const live = rows.filter(isLive);
  if (live.length === 0) {
    await tx.remove("mealDishes", mealDishId(meal.date, meal.slot, dishId));
  }
  for (const { id } of live) await tx.remove("mealDishes", id);
}

interface MealContent {
  dishes: MealDish[];
  notes: MealNote[];
  remarks: MealRemark[];
}

/** What the order of addition of a meal is read from. */
interface MealRow {
  id: string;
  createdAt: string | null;
  createdVersion?: number | null;
}

/**
 * Order in which a move writes the rows of a meal, that of their addition:
 * those known to the server by the time of their creation, then, in one push,
 * by its order (`createdVersion`, dishes only); then those created on this
 * device, in the order of the queue (`pending`).
 */
function compareMealRows(pending: ReadonlyMap<string, number>) {
  return (a: MealRow, b: MealRow): number =>
    (a.createdAt ?? "9999").localeCompare(b.createdAt ?? "9999") ||
    (a.createdVersion ?? 0) - (b.createdVersion ?? 0) ||
    (pending.get(a.id) ?? 0) - (pending.get(b.id) ?? 0);
}

/** What a meal holds, in order of addition. */
async function contentOf(
  tx: WriteContext,
  { date, slot }: MealRef,
  pending: ReadonlyMap<string, number>,
  shownDish: ShownDish,
): Promise<MealContent> {
  const dishes: MealDish[] = [];
  for (const row of await tx.where("mealDishes", "date", date)) {
    if (row.slot !== slot || !isLive(row) || row.conflictOf !== null) continue;
    // A dish deleted from the list of dishes shows nowhere: it stays there.
    // One merged into another shows that one, and moves as it is stored.
    const dish = await tx.get("dishes", shownDish(row.dishId));
    if (dish !== undefined && isLive(dish)) dishes.push(row);
  }
  const order = compareMealRows(pending);
  // Versions set aside included: they are those of this meal, and follow it.
  const textsOf = <Row extends MealNote | MealRemark>(rows: Row[]) =>
    rows.filter((row) => row.slot === slot && isLive(row)).sort(order);
  return {
    dishes: dishes.sort(order),
    notes: textsOf(await tx.where("mealNotes", "date", date)),
    remarks: textsOf(await tx.where("mealRemarks", "date", date)),
  };
}

/**
 * Moves everything a meal holds to another one, whose content takes its
 * place if there is any. Both are read here, in the transaction: what is
 * done is what they hold now, whatever the screen showed. A dish that is in
 * both stays in both, and nothing is written for it. Null when there is
 * nothing to move.
 */
export async function moveMeal(
  tx: WriteContext,
  from: MealRef,
  to: MealRef,
): Promise<MealMove | null> {
  if (sameMeal(from, to)) return null;
  const pending = await tx.pendingOrder();
  const shownDish = shownDishOf(await tx.all("dishes"));
  const leaving = await contentOf(tx, from, pending, shownDish);
  const coming = await contentOf(tx, to, pending, shownDish);
  // A note alone is no planned meal, and it moves all the same. A version of
  // a note set aside shows nowhere in Menus: it makes no slot taken.
  const isEmpty = ({ dishes, notes, remarks }: MealContent) =>
    dishes.length + notes.length === 0 &&
    remarks.every((row) => row.conflictOf !== null);
  if (isEmpty(leaving)) return null;

  const move: MealMove = {
    from: mealOf(from),
    to: mealOf(to),
    swapped: !isEmpty(coming),
    dishes: [],
    notes: [],
    remarks: [],
  };
  const transfer = async (
    content: MealContent,
    other: MealContent,
    source: MealRef,
    target: MealRef,
  ) => {
    for (const { dishId } of content.dishes) {
      const shown = shownDish(dishId);
      if (other.dishes.some((row) => shownDish(row.dishId) === shown)) continue;
      await moveDish(tx, dishId, source, target);
      move.dishes.push({ dishId, from: source, to: target });
    }
    for (const [, part] of TEXT_TABLES) {
      for (const { id } of content[part]) {
        move[part].push({ id, from: source, to: target });
      }
    }
  };
  await transfer(leaving, coming, move.from, move.to);
  if (move.swapped) await transfer(coming, leaving, move.to, move.from);
  for (const [table, part] of TEXT_TABLES) {
    const rows = originalsFirst([...leaving[part], ...coming[part]]);
    const rank = new Map(rows.map(({ id }, index) => [id, index]));
    move[part].sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
    for (const { id, to: target } of move[part]) {
      await tx.update(table, id, target);
    }
  }
  return move;
}

/**
 * Texts, each before the versions of it that were set aside. The server makes
 * those of the same meal follow their original (`moveCopies`): in a swap, one
 * that went first would be with it for a moment, and be taken back.
 */
function originalsFirst<Row extends MealNote | MealRemark>(rows: Row[]) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const depth = (row: Row): number => {
    const original = row.conflictOf === null ? null : byId.get(row.conflictOf);
    if (original === undefined) return 1;
    return original === null ? 0 : depth(original) + 1;
  };
  return [...rows].sort((a, b) => depth(a) - depth(b));
}

async function moveDish(
  tx: WriteContext,
  dishId: string,
  from: MealRef,
  to: MealRef,
): Promise<void> {
  const source = mealDishId(from.date, from.slot, dishId);
  // Created before the other is deleted: sent in two parts, the dish is in
  // both meals for a moment, never in none.
  const target = await placeDish(tx, to, dishId);
  await carryState(tx, source, target);
  await tx.remove("mealDishes", source, { movedTo: target });
}

/**
 * « Annuler » of a move: its dishes and its texts go back, with what was
 * done on their articles since. What was added to either meal meanwhile
 * stays; a dish or a text taken out or moved again meanwhile is left alone.
 * A dish planned again in its first meal meanwhile is there once, with the
 * latest gesture made on each article for either.
 */
export async function undoMealMove(
  tx: WriteContext,
  move: MealMove,
): Promise<void> {
  for (const { dishId, from, to } of move.dishes) {
    const there = mealDishId(to.date, to.slot, dishId);
    const moved = await tx.get("mealDishes", there);
    if (moved === undefined || !isLive(moved)) continue;
    const id = mealDishId(from.date, from.slot, dishId);
    const row = await tx.get("mealDishes", id);
    if (row !== undefined && isLive(row)) {
      await mergeState(tx, there, id);
      await tx.remove("mealDishes", there, { movedTo: id });
    } else {
      await moveDish(tx, dishId, to, from);
    }
  }
  for (const [table, part] of TEXT_TABLES) {
    for (const { id, from, to } of move[part]) {
      const row = await tx.get(table, id);
      if (row === undefined || !isLive(row) || !sameMeal(row, to)) continue;
      await tx.update(table, id, from);
    }
  }
}
