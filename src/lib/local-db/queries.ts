/**
 * Reads of the screens, as pure functions of a snapshot of the local
 * database. The hooks of ./hooks run them again whenever the database
 * changes; nothing here knows about Dexie or React.
 *
 * Deleted rows are left out, and so are the children of a deleted row.
 * Conflict copies are kept and placed right after their original, so that a
 * screen can show them with the conflict mention (ADR 0001, § 6.2).
 */
import { toCivilDate, windowDates, type CivilDate } from "@/lib/model/dates";
import { householdSettingsId, type MealSlot } from "@/lib/model/ids";
import { EVERY_INITIAL_CATEGORY } from "@/lib/model/initial-data";
import { courseRank, type Course } from "@/lib/model/courses";
import { rememberItems, type RememberedItem } from "@/lib/model/item-memory";
import { normalizeLabel, searchKey } from "@/lib/model/labels";
import { shownMealDishes } from "@/lib/model/merged-dishes";
import { planLengthOf, type PlanLength } from "@/lib/model/plan-length";
import type {
  Category,
  Dataset,
  Dish,
  DishIngredient,
  MealDish,
  MealNote,
  MealRemark,
  RegularItem,
  ShoppingItem,
  Store,
} from "@/lib/model/schema";
import {
  buildShoppingList,
  dishUsualStore,
  type ShoppingLine,
} from "@/lib/model/shopping-list";
import { TABLE_NAMES } from "@/lib/model/tables";

import type { LocalDb } from "./db";
import { readCursor } from "./meta";
import type { Mutation } from "./mutations";
import type { Seen } from "./write";

/** Every row of the local database, and what is still waiting to be sent. */
export interface Snapshot extends Dataset {
  /**
   * Rows with a pending mutation, with the place of their first pending
   * mutation in the queue.
   */
  pending: ReadonlyMap<string, number>;
  /** The pending mutations of each row: what they change, and from what. */
  unsent: ReadonlyMap<
    string,
    Pick<Mutation, "fields" | "baseVersion" | "knownVersion">[]
  >;
  /** How far the device has received the changes of the others. */
  cursor: number;
}

/** A row a form can change, with the version it is shown in (ticket #190). */
export type Shown<Row> = Row & { seen: Seen };

export interface CategoryView extends Shown<Category> {
  /** Number of dishes that carry this category. */
  dishCount: number;
}

export interface IngredientView extends DishIngredient {
  /** Null without a default store, or when that store has been deleted. */
  defaultStore: Store | null;
}

export interface DishView extends Dish {
  /**
   * The store chosen for the dish, used while it has no ingredient (ticket
   * #124). Null without one, or when that store has been deleted.
   */
  defaultStore: Store | null;
  /** Sorted by label. */
  categories: Category[];
  /** In display order. */
  ingredients: IngredientView[];
  /** True while a change of the dish, its categories or its lines waits. */
  pending: boolean;
  /** The versions shown, for what is written from this view later. */
  seen: Seen;
}

/** An article the household buys regularly (ticket #164). */
export interface RegularItemView extends Shown<RegularItem> {
  /** Null without a store, or when that store has been deleted. */
  store: Store | null;
  /** The versions set aside by a conflict, still to be sorted. */
  copies: RegularItemView[];
}

export interface DishFilter {
  /** Text typed in the search field: matches the name, accents ignored. */
  search?: string;
  /** Keeps the dishes that have every one of these categories (ticket #154). */
  categoryIds?: readonly string[];
  /** Keeps the dishes of this course only. */
  course?: Course | null;
}

export interface DishList {
  /** Dishes matching the filter, sorted by name. */
  dishes: DishView[];
  /** Number of dishes without the filter ("3 plats sur 15"). */
  total: number;
}

export interface MealEntry {
  /** Its row, whose `dishId` is the dish shown (`shownMealDishes`). */
  mealDish: MealDish;
  /**
   * The dish, even deleted: past meals keep showing it. Never one merged
   * into another (ticket #275): the dish kept is there instead.
   */
  dish: DishView;
  /** True while this entry or its dish has a change waiting to be sent. */
  pending: boolean;
}

/** A free text entry of a meal ("Restaurant"). */
export interface MealNoteEntry {
  note: MealNote;
  /** The version it is shown in (ticket #190). */
  seen: Seen;
  /** True while a change of this entry waits to be sent. */
  pending: boolean;
}

/** The note of a meal (« 6 personnes, invités »), beside its lines. */
export interface MealRemarkEntry {
  remark: MealRemark;
  /** True while a change of this note waits to be sent. */
  pending: boolean;
}

/** One line of a meal: a dish, or free text. */
export type MealItem =
  ({ kind: "dish" } & MealEntry) | ({ kind: "note" } & MealNoteEntry);

export interface DayMeals {
  date: CivilDate;
  /** Dishes of each meal: starter, main, dessert, each in order of addition. */
  lunch: MealEntry[];
  dinner: MealEntry[];
  /**
   * Everything in each meal, dishes and free text mixed, in the order they
   * were added. Empty: no meal.
   */
  items: Record<MealSlot, MealItem[]>;
  /**
   * The note of each meal (ticket #179), apart from its lines: it makes no
   * meal. One at most, unless a note was moved to a meal while another was
   * written there: both are given, the oldest first. A version set aside in
   * a conflict is not: only the note in place is.
   */
  remarks: Record<MealSlot, MealRemarkEntry[]>;
}

/** A meal to come where a dish is planned. */
export interface UpcomingMeal {
  date: CivilDate;
  slot: MealSlot;
}

/** A line of the shopping list, with what the list screen shows of it. */
export interface ShoppingLineView extends ShoppingLine {
  /** True while a gesture on this line waits to be sent. */
  pending: boolean;
  /**
   * The usual store of the ingredients of the line (null: no store), from
   * the dishes; undefined for an article typed by hand.
   */
  usualStoreId: string | null | undefined;
  /**
   * Set when the line was moved, for this list, away from the usual store of
   * its ingredients: that store (null: it had none). « Déplacé depuis… »
   */
  movedFrom: { store: Store | null } | null;
  /**
   * The article typed by hand behind the line, if any: its conflict mention,
   * and what renaming or deleting it applies to.
   */
  manualItem: Shown<ShoppingItem> | null;
}

export interface ShoppingSection {
  /** Null for the articles without a store, always last. */
  store: Store | null;
  lines: ShoppingLineView[];
}

export interface ShoppingListView {
  /** Every line, in the order of the list (`compareLines`). */
  lines: ShoppingLineView[];
  /** The same lines by store, in the order of the stores. */
  sections: ShoppingSection[];
  /**
   * Number of lines still to buy, « pas urgent » left out (ticket #138): the
   * badge of the Courses tab counts these only.
   */
  remainingCount: number;
  /** Number of lines « pas urgent », still to buy later. */
  notUrgentCount: number;
}

const collator = new Intl.Collator("fr", {
  sensitivity: "base",
  numeric: true,
});
const byLabel = (a: { label: string }, b: { label: string }) =>
  collator.compare(a.label, b.label);
const INITIAL_RANK = new Map(
  EVERY_INITIAL_CATEGORY.map((category, index) => [category.id, index]),
);
/**
 * Display order of categories, as in the mockups: the ones the household
 * started with in their own order (Rapide, Froid, and between them Normal
 * and Long for a household that kept them), even once renamed, then the
 * others by label.
 */
const byCategoryOrder = (
  a: { id: string; label: string },
  b: { id: string; label: string },
) =>
  (INITIAL_RANK.get(a.id) ?? INITIAL_RANK.size) -
    (INITIAL_RANK.get(b.id) ?? INITIAL_RANK.size) || byLabel(a, b);
const byName = (a: { name: string }, b: { name: string }) =>
  collator.compare(a.name, b.name);
const byPosition = (a: { position: number }, b: { position: number }) =>
  a.position - b.position;
const isLive = (row: { deletedAt: string | null }) => row.deletedAt === null;

/** Reads the whole local database in one consistent read. */
export function readSnapshot(db: LocalDb): Promise<Snapshot> {
  return db.transaction("r", db.tables, async () => {
    const [tables, mutations, cursor] = await Promise.all([
      Promise.all(TABLE_NAMES.map((table) => db.table(table).toArray())),
      db.mutations.orderBy("seq").toArray(),
      readCursor(db),
    ]);
    const pending = new Map<string, number>();
    const unsent = new Map<string, Mutation[]>();
    for (const mutation of mutations) {
      const others = unsent.get(mutation.rowId);
      if (others === undefined) unsent.set(mutation.rowId, [mutation]);
      else others.push(mutation);
      if (!pending.has(mutation.rowId)) {
        pending.set(mutation.rowId, mutation.seq);
      }
    }
    return {
      ...(Object.fromEntries(
        TABLE_NAMES.map((table, index) => [table, tables[index]]),
      ) as Dataset),
      pending,
      unsent,
      cursor,
    };
  });
}

/**
 * Sorts originals and puts each conflict copy right after the row it was
 * copied from. A copy whose original is not in the list is sorted as a row
 * of its own. A copy may have copies too, when it was changed on both sides
 * before being sorted: no row is ever left out, since the form of a dish
 * deletes the ingredients it did not show (ticket #185).
 */
export function withCopiesAfterOriginals<
  Row extends { id: string; conflictOf: string | null },
>(rows: Row[], compare: (a: Row, b: Row) => number): Row[] {
  const ids = new Set(rows.map((row) => row.id));
  const copies = new Map<string, Row[]>();
  const roots: Row[] = [];
  for (const row of rows) {
    if (row.conflictOf !== null && ids.has(row.conflictOf)) {
      copies.set(row.conflictOf, [...(copies.get(row.conflictOf) ?? []), row]);
    } else {
      roots.push(row);
    }
  }
  const withCopies = (row: Row): Row[] => [
    row,
    ...(copies.get(row.id) ?? []).sort(compare).flatMap(withCopies),
  ];
  return roots.sort(compare).flatMap(withCopies);
}

/**
 * The versions of the rows a view shows (ticket #190): a dish, its links and
 * its lines, or one row. A pending change hides what was received since for its fields: the
 * view shows them as they were when it was made, and nothing says the
 * household saw a later value.
 */
class SeenRows implements Seen {
  readonly cursor: number;
  // Private, so that two views of the same rows are equal.
  readonly #unsent: Snapshot["unsent"];
  readonly #received: ReadonlyMap<string, number>;

  constructor(
    { unsent, cursor }: Snapshot,
    received: ReadonlyMap<string, number>,
  ) {
    this.#unsent = unsent;
    this.#received = received;
    let known = cursor;
    for (const [rowId, version] of received) {
      for (const { baseVersion, knownVersion } of unsent.get(rowId) ?? []) {
        if (baseVersion < version) known = Math.min(known, knownVersion);
      }
    }
    this.cursor = known;
  }

  versionOf(rowId: string, fields: string[]): number | undefined {
    const version = this.#received.get(rowId);
    if (version === undefined) return undefined;
    const hiding = (this.#unsent.get(rowId) ?? []).filter(
      (pending) =>
        fields.length === 0 ||
        fields.some((name) => Object.hasOwn(pending.fields, name)),
    );
    return Math.min(version, ...hiding.map((pending) => pending.baseVersion));
  }
}

/** The version a row is shown in, for a form that changes this row alone. */
const seenRow = (
  snapshot: Snapshot,
  { id, serverVersion }: { id: string; serverVersion: number | null },
): Seen => new SeenRows(snapshot, new Map([[id, serverVersion ?? 0]]));

/** Views of every dish, deleted ones included, by identifier. */
function dishViews(snapshot: Snapshot): Map<string, DishView> {
  const categories = new Map(
    snapshot.categories.filter(isLive).map((row) => [row.id, row]),
  );
  const stores = new Map(
    snapshot.stores.filter(isLive).map((row) => [row.id, row]),
  );
  // Deleted rows too: a link taken off, seen as such, may be put back.
  const received = new Map<string, Map<string, number>>();
  for (const { id, serverVersion } of snapshot.dishes) {
    received.set(id, new Map([[id, serverVersion ?? 0]]));
  }
  for (const row of [...snapshot.dishCategories, ...snapshot.dishIngredients]) {
    received.get(row.dishId)?.set(row.id, row.serverVersion ?? 0);
  }
  const views = new Map<string, DishView>(
    snapshot.dishes.map((dish) => [
      dish.id,
      {
        ...dish,
        defaultStore:
          dish.defaultStoreId === null
            ? null
            : (stores.get(dish.defaultStoreId) ?? null),
        categories: [],
        ingredients: [],
        pending: snapshot.pending.has(dish.id),
        seen: new SeenRows(snapshot, received.get(dish.id)!),
      },
    ]),
  );

  for (const link of snapshot.dishCategories) {
    const view = views.get(link.dishId);
    if (view === undefined) continue;
    if (snapshot.pending.has(link.id)) view.pending = true;
    const category = categories.get(link.categoryId);
    if (isLive(link) && category !== undefined) view.categories.push(category);
  }
  for (const line of snapshot.dishIngredients) {
    const view = views.get(line.dishId);
    if (view === undefined) continue;
    if (snapshot.pending.has(line.id)) view.pending = true;
    if (!isLive(line)) continue;
    view.ingredients.push({
      ...line,
      defaultStore:
        line.defaultStoreId === null
          ? null
          : (stores.get(line.defaultStoreId) ?? null),
    });
  }
  for (const view of views.values()) {
    view.categories = withCopiesAfterOriginals(
      view.categories,
      byCategoryOrder,
    );
    view.ingredients = withCopiesAfterOriginals(view.ingredients, byPosition);
  }
  return views;
}

/** The dishes of the household, sorted by name. */
export function selectDishes(snapshot: Snapshot): DishView[] {
  return withCopiesAfterOriginals(
    [...dishViews(snapshot).values()].filter(isLive),
    byName,
  );
}

/** One dish with its categories and ingredients; null if absent or deleted. */
export function selectDish(snapshot: Snapshot, id: string): DishView | null {
  const view = dishViews(snapshot).get(id);
  return view !== undefined && isLive(view) ? view : null;
}

/** Search by name, filters by category and by course, combined. */
export function filterDishes(
  dishes: DishView[],
  { search = "", categoryIds = [], course = null }: DishFilter = {},
): DishView[] {
  const wanted = searchKey(search);
  return dishes.filter(
    (dish) =>
      (wanted === "" || searchKey(dish.name).includes(wanted)) &&
      categoryIds.every((id) =>
        dish.categories.some((category) => category.id === id),
      ) &&
      (course === null || dish.course === course),
  );
}

/** The categories of the household, sorted by label, with their use. */
export function selectCategories(snapshot: Snapshot): CategoryView[] {
  const liveDishes = new Set(
    snapshot.dishes.filter(isLive).map((dish) => dish.id),
  );
  const dishCounts = new Map<string, number>();
  for (const link of snapshot.dishCategories) {
    if (isLive(link) && liveDishes.has(link.dishId)) {
      dishCounts.set(
        link.categoryId,
        (dishCounts.get(link.categoryId) ?? 0) + 1,
      );
    }
  }
  return withCopiesAfterOriginals(
    snapshot.categories.filter(isLive).map((row) => ({
      ...row,
      dishCount: dishCounts.get(row.id) ?? 0,
      seen: seenRow(snapshot, row),
    })),
    byCategoryOrder,
  );
}

/**
 * The last day before `today` each dish was in a meal, however long ago:
 * « Dernière fois » in the choice of a dish. Dishes never eaten are absent.
 */
export function selectLastMealDates(
  snapshot: Snapshot,
  today: CivilDate,
): Map<string, CivilDate> {
  const last = new Map<string, CivilDate>();
  for (const row of shownMealDishes(snapshot)) {
    if (row.date >= today) continue;
    const known = last.get(row.dishId);
    if (known === undefined || row.date > known) last.set(row.dishId, row.date);
  }
  return last;
}

/** How much a dish is used in meals: « Repas » and « Dernier » of the table. */
export interface MealUse {
  /** Number of meals where the dish is, past and planned. */
  count: number;
  /** The last day before `today` it was in a meal; null if never. */
  lastDate: CivilDate | null;
  /** The first day from `today` on it is planned; null if not planned. */
  nextDate: CivilDate | null;
}

/** The use of a dish in no meal at all: « Jamais ». */
export const NO_MEAL_USE: MealUse = {
  count: 0,
  lastDate: null,
  nextDate: null,
};

/**
 * The use of each dish in the meals, past and planned, however long ago or
 * far ahead. A meal counts once even if the dish appears twice in it (a
 * conflict copy of its line). Today's meals are planned ones, as for
 * `isUpcoming`. Dishes in no live meal are absent: read them as
 * `NO_MEAL_USE`.
 */
export function selectMealUses(
  snapshot: Snapshot,
  today: CivilDate,
): Map<string, MealUse> {
  const uses = new Map<string, MealUse>();
  const meals = new Set<string>();
  for (const row of shownMealDishes(snapshot)) {
    const meal = `${row.dishId} ${row.date} ${row.slot}`;
    if (meals.has(meal)) continue;
    meals.add(meal);
    let use = uses.get(row.dishId);
    if (use === undefined) {
      use = { count: 0, lastDate: null, nextDate: null };
      uses.set(row.dishId, use);
    }
    use.count += 1;
    if (row.date < today) {
      if (use.lastDate === null || row.date > use.lastDate) {
        use.lastDate = row.date;
      }
    } else if (use.nextDate === null || row.date < use.nextDate) {
      use.nextDate = row.date;
    }
  }
  return uses;
}

/** A free text already written in a meal, past or to come. */
export interface NoteUse {
  /** As written the last time. */
  label: string;
  /** The last day before `today` it was in a meal; null if never. */
  lastDate: CivilDate | null;
  /** The first day from `today` on it is planned; null if not planned. */
  nextDate: CivilDate | null;
}

/**
 * The free texts of the meals, one per text (case and spaces aside), the
 * most recently used first: « Déjà noté » in the choice of a dish. A text in
 * no live meal any more is not given.
 */
export function selectNoteUses(
  snapshot: Snapshot,
  today: CivilDate,
): NoteUse[] {
  const uses = new Map<string, NoteUse & { latest: CivilDate }>();
  for (const note of snapshot.mealNotes) {
    if (!isLive(note)) continue;
    const key = normalizeLabel(note.label);
    const use = uses.get(key) ?? {
      label: note.label,
      lastDate: null,
      nextDate: null,
      latest: note.date,
    };
    if (note.date >= use.latest) {
      use.latest = note.date;
      use.label = note.label;
    }
    if (note.date < today) {
      if (use.lastDate === null || note.date > use.lastDate) {
        use.lastDate = note.date;
      }
    } else if (use.nextDate === null || note.date < use.nextDate) {
      use.nextDate = note.date;
    }
    uses.set(key, use);
  }
  return [...uses.values()]
    .sort(
      (a, b) =>
        (b.lastDate ?? "").localeCompare(a.lastDate ?? "") ||
        (a.nextDate ?? "").localeCompare(b.nextDate ?? "") ||
        collator.compare(a.label, b.label),
    )
    .map(({ label, lastDate, nextDate }) => ({ label, lastDate, nextDate }));
}

/** The stores of the household, in display order. */
export function selectStores(snapshot: Snapshot): Shown<Store>[] {
  return withCopiesAfterOriginals(
    snapshot.stores
      .filter(isLive)
      .map((row) => ({ ...row, seen: seenRow(snapshot, row) })),
    byPosition,
  );
}

/**
 * The rows of the regular items that have a place of their own, in the order
 * of the household: a copy still to be sorted goes with its original. Two
 * articles created at the same time may share a position: the identifier
 * settles it, the same on every device.
 */
export function regularItemRoots(rows: readonly RegularItem[]): RegularItem[] {
  const live = rows.filter(isLive);
  const ids = new Set(live.map((row) => row.id));
  return live
    .filter((row) => row.conflictOf === null || !ids.has(row.conflictOf))
    .sort((a, b) => byPosition(a, b) || a.id.localeCompare(b.id));
}

/** The regular items, in the order of the household (ticket #164). */
export function selectRegularItems(snapshot: Snapshot): RegularItemView[] {
  const stores = new Map(
    snapshot.stores.filter(isLive).map((store) => [store.id, store]),
  );
  const view = (row: RegularItem): RegularItemView => ({
    ...row,
    store: row.storeId === null ? null : (stores.get(row.storeId) ?? null),
    seen: seenRow(snapshot, row),
    copies: snapshot.regularItems
      .filter((copy) => isLive(copy) && copy.conflictOf === row.id)
      .map(view),
  });
  return regularItemRoots(snapshot.regularItems).map(view);
}

/**
 * The default store of the household (ticket #101), where the planned dishes
 * without ingredient go: null without one, or once that store is deleted.
 */
export function selectDefaultStoreId(snapshot: Snapshot): string | null {
  const id =
    snapshot.householdSettings.find(
      (row) => row.id === householdSettingsId() && row.deletedAt === null,
    )?.defaultStoreId ?? null;
  return id !== null &&
    snapshot.stores.some((store) => store.id === id && isLive(store))
    ? id
    : null;
}

/**
 * How many days the planned period lasts, from today (ticket #127): the
 * choice of the household, 7 without one. See `planLengthOf`.
 */
export function selectPlanLength(snapshot: Snapshot): PlanLength {
  return planLengthOf(
    snapshot.householdSettings.find(
      (row) => row.id === householdSettingsId() && row.deletedAt === null,
    ),
  );
}

/** How many ingredients of the dishes carry each store. */
export interface StoreUses {
  /** By store id; a store no ingredient carries is absent. */
  byStore: Record<string, number>;
  /** Ingredients without store, or whose store was deleted. */
  none: number;
  /**
   * Dishes without ingredient by their store (ticket #124); a store no such
   * dish has is absent.
   */
  dishesByStore: Record<string, number>;
  /**
   * Regular items by their store (ticket #164); a store none of them has is
   * absent.
   */
  regularItemsByStore: Record<string, number>;
}

/**
 * The ingredients of the live dishes, counted by store: what the stores
 * screen shows, and what goes « Sans magasin » when a store is deleted;
 * the same for the dishes without ingredient that have a store, and for the
 * regular items.
 */
export function selectStoreUses(snapshot: Snapshot): StoreUses {
  const liveDishes = new Set(
    snapshot.dishes.filter(isLive).map((dish) => dish.id),
  );
  const liveStores = new Set(
    snapshot.stores.filter(isLive).map((store) => store.id),
  );
  const byStore: Record<string, number> = {};
  let none = 0;
  for (const line of snapshot.dishIngredients) {
    if (!isLive(line) || !liveDishes.has(line.dishId)) continue;
    const storeId = line.defaultStoreId;
    if (storeId !== null && liveStores.has(storeId)) {
      byStore[storeId] = (byStore[storeId] ?? 0) + 1;
    } else {
      none += 1;
    }
  }
  const withIngredients = new Set(
    snapshot.dishIngredients.filter(isLive).map((line) => line.dishId),
  );
  const dishesByStore: Record<string, number> = {};
  for (const dish of snapshot.dishes) {
    const storeId = dish.defaultStoreId;
    // A conflict copy is in no meal: nothing of it goes to the list.
    if (!isLive(dish) || dish.conflictOf !== null) continue;
    if (withIngredients.has(dish.id)) continue;
    if (storeId !== null && liveStores.has(storeId)) {
      dishesByStore[storeId] = (dishesByStore[storeId] ?? 0) + 1;
    }
  }
  const regularItemsByStore: Record<string, number> = {};
  for (const { store } of selectRegularItems(snapshot)) {
    if (store === null) continue;
    regularItemsByStore[store.id] = (regularItemsByStore[store.id] ?? 0) + 1;
  }
  return { byStore, none, dishesByStore, regularItemsByStore };
}

/**
 * The meals of the `length` days starting at `from`: one entry per day, with
 * or without meals. Without `length`, the planned period of the household.
 */
export function selectMeals(
  snapshot: Snapshot,
  from: CivilDate,
  length: number = selectPlanLength(snapshot),
): DayMeals[] {
  const dishes = dishViews(snapshot);
  const days = new Map<CivilDate, DayMeals>(
    windowDates(from, length).map((date) => [
      date,
      {
        date,
        lunch: [],
        dinner: [],
        items: { lunch: [], dinner: [] },
        remarks: { lunch: [], dinner: [] },
      },
    ]),
  );

  for (const mealDish of shownMealDishes(snapshot)) {
    const day = days.get(mealDish.date);
    const dish = dishes.get(mealDish.dishId);
    if (day === undefined || dish === undefined) continue;
    day[mealDish.slot].push({
      mealDish,
      dish,
      pending: snapshot.pending.has(mealDish.id) || dish.pending,
    });
  }

  // Order of addition: rows known to the server by creation time, then the
  // rows created on this device, in the order of the queue.
  const addedAt = (row: { id: string; createdAt: string | null }) =>
    [row.createdAt ?? "9999", snapshot.pending.get(row.id) ?? 0] as const;
  const itemRow = (item: MealItem) =>
    item.kind === "dish" ? item.mealDish : item.note;
  const itemName = (item: MealItem) =>
    item.kind === "dish" ? item.dish.name : item.note.label;
  const byAddition = (a: MealItem, b: MealItem) => {
    const [aTime, aSeq] = addedAt(itemRow(a));
    const [bTime, bSeq] = addedAt(itemRow(b));
    return (
      aTime.localeCompare(bTime) ||
      aSeq - bSeq ||
      collator.compare(itemName(a), itemName(b))
    );
  };

  for (const note of snapshot.mealNotes) {
    const day = days.get(note.date);
    if (!isLive(note) || day === undefined) continue;
    day.items[note.slot].push({
      kind: "note",
      note,
      seen: seenRow(snapshot, note),
      pending: snapshot.pending.has(note.id),
    });
  }
  for (const remark of snapshot.mealRemarks) {
    const day = days.get(remark.date);
    if (!isLive(remark) || remark.conflictOf !== null || day === undefined) {
      continue;
    }
    day.remarks[remark.slot].push({
      remark,
      pending: snapshot.pending.has(remark.id),
    });
  }
  const slots: MealSlot[] = ["lunch", "dinner"];
  for (const day of days.values()) {
    for (const slot of slots) {
      day.remarks[slot].sort(({ remark: a }, { remark: b }) => {
        const [aTime, aSeq] = addedAt(a);
        const [bTime, bSeq] = addedAt(b);
        return (
          aTime.localeCompare(bTime) || aSeq - bSeq || a.id.localeCompare(b.id)
        );
      });
      day.items[slot].push(
        ...day[slot].map((entry) => ({ kind: "dish" as const, ...entry })),
      );
      day.items[slot] = inCourseOrder(day.items[slot].sort(byAddition));
      day[slot] = day.items[slot].flatMap((item) =>
        item.kind === "dish"
          ? [
              {
                mealDish: item.mealDish,
                dish: item.dish,
                pending: item.pending,
              },
            ]
          : [],
      );
    }
  }
  return [...days.values()];
}

/**
 * The entries of a meal, in order of addition, with its dishes in the order
 * of the courses: starter, main, dessert; dishes of the same course in order
 * of addition. A free text entry keeps its place among the entries: the
 * dishes move around it, in the places dishes held.
 */
function inCourseOrder(items: MealItem[]): MealItem[] {
  const dishes = items
    .filter((item) => item.kind === "dish")
    // Stable: the order of addition stays within a course.
    .sort((a, b) => courseRank(a.dish.course) - courseRank(b.dish.course));
  let next = 0;
  return items.map((item) => (item.kind === "dish" ? dishes[next++]! : item));
}

/**
 * Whether a dish planned in a meal counts as "to come" on `today`: today's
 * meals included. The same rule decides what deleting a dish takes out of
 * the meals (`dishes.remove`).
 */
export function isUpcoming(
  mealDish: Pick<MealDish, "date" | "deletedAt">,
  today: CivilDate,
): boolean {
  return mealDish.deletedAt === null && mealDish.date >= today;
}

/**
 * The meals from `today` on where the dish is planned, in time order: what
 * deleting it would take it out of. Exact, however far ahead it is planned.
 */
export function selectUpcomingMeals(
  snapshot: Snapshot,
  dishId: string | readonly string[],
  today: CivilDate,
): UpcomingMeal[] {
  const slots: MealSlot[] = ["lunch", "dinner"];
  const dishIds = new Set(typeof dishId === "string" ? [dishId] : dishId);
  const meals = new Map<string, UpcomingMeal>();
  for (const mealDish of shownMealDishes(snapshot)) {
    if (!dishIds.has(mealDish.dishId) || !isUpcoming(mealDish, today)) {
      continue;
    }
    const { date, slot } = mealDish;
    meals.set(`${date} ${slot}`, { date, slot });
  }
  return [...meals.values()].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      slots.indexOf(a.slot) - slots.indexOf(b.slot),
  );
}

/**
 * Number of meals planned in the days given: a meal is a slot with a dish or
 * a free text entry ("Restaurant" is planned too).
 */
export function countPlannedMeals(days: DayMeals[]): number {
  return days.reduce(
    (count, day) =>
      count +
      (day.items.lunch.length > 0 ? 1 : 0) +
      (day.items.dinner.length > 0 ? 1 : 0),
    0,
  );
}

/** An article typed by hand, checked on a day before `day`. */
const isBoughtBefore = (item: ShoppingItem, day: CivilDate) =>
  item.kind === "manual" &&
  item.checked &&
  item.checkedAt !== null &&
  toCivilDate(new Date(item.checkedAt)) < day;

/** What the lines of the list are read against. */
interface LineContext {
  snapshot: Snapshot;
  stores: Store[];
  /** Usual store of each ingredient line, by identifier. */
  usualStores: Map<string, string | null>;
  /** Usual store of a dish without ingredient, by dish (`dishUsualStore`). */
  dishStores: Map<string, string | null>;
  items: Map<string, ShoppingItem>;
}

function lineView(line: ShoppingLine, context: LineContext): ShoppingLineView {
  const { snapshot, stores, usualStores, dishStores, items } = context;
  let usualStoreId: string | null | undefined;
  let movedFrom: ShoppingLineView["movedFrom"] = null;
  let manualItem: ShoppingLineView["manualItem"] = null;
  for (const source of line.sources) {
    if (source.kind === "manual") {
      const item = items.get(source.itemId);
      if (manualItem === null && item !== undefined) {
        manualItem = { ...item, seen: seenRow(snapshot, item) };
      }
      continue;
    }
    const usual =
      source.kind === "dish"
        ? (dishStores.get(source.dishId) ?? null)
        : (usualStores.get(source.dishIngredientId) ?? null);
    usualStoreId ??= usual;
    if (movedFrom === null && usual !== line.storeId) {
      movedFrom = {
        store: stores.find((store) => store.id === usual) ?? null,
      };
    }
  }
  return {
    ...line,
    pending: line.sources.some((source) => snapshot.pending.has(source.itemId)),
    usualStoreId,
    movedFrom,
    manualItem,
  };
}

/**
 * The shopping list of the `length` days starting at `from`, by store;
 * without `length`, the planned period of the household.
 * A deleted store counts as no store; a deleted dish brings no ingredient.
 * An article typed by hand leaves the list at the end of the day it was
 * checked: from the next day on, it is no longer given.
 */
export function selectShoppingList(
  snapshot: Snapshot,
  from: CivilDate,
  length: number = selectPlanLength(snapshot),
): ShoppingListView {
  const stores = selectStores(snapshot);
  const known = new Set(stores.map((store) => store.id));
  const liveStore = (id: string | null) =>
    id !== null && known.has(id) ? id : null;
  const defaultStoreId = selectDefaultStoreId(snapshot);

  const built = buildShoppingList(
    {
      dishes: snapshot.dishes.filter(isLive).map((dish) => ({
        ...dish,
        defaultStoreId: liveStore(dish.defaultStoreId),
      })),
      dishIngredients: snapshot.dishIngredients.map((line) => ({
        ...line,
        defaultStoreId: liveStore(line.defaultStoreId),
      })),
      mealDishes: shownMealDishes(snapshot),
      shoppingItems: snapshot.shoppingItems
        .filter((item) => !isBoughtBefore(item, from))
        .map((item) => ({ ...item, storeId: liveStore(item.storeId) })),
      shoppingDishes: snapshot.shoppingDishes.map((state) => ({
        ...state,
        storeId: liveStore(state.storeId),
      })),
      // The places of a deleted store are left out: its articles go to « Sans
      // magasin » and take the places of « Sans magasin » (ticket #138).
      shoppingPlaces: snapshot.shoppingPlaces.filter(
        (place) => place.storeId === null || known.has(place.storeId),
      ),
      shoppingOrders: snapshot.shoppingOrders,
      defaultStoreId,
      // The rows not sent yet, in the order of their creation (ticket #158).
      pendingOrder: snapshot.pending,
    },
    from,
    length,
  );
  const context: LineContext = {
    snapshot,
    stores,
    usualStores: new Map(
      snapshot.dishIngredients.map((row) => [
        row.id,
        liveStore(row.defaultStoreId),
      ]),
    ),
    dishStores: new Map(
      snapshot.dishes.map((dish) => [
        dish.id,
        dishUsualStore(liveStore(dish.defaultStoreId), defaultStoreId),
      ]),
    ),
    items: new Map(snapshot.shoppingItems.map((item) => [item.id, item])),
  };
  const lines = built.map((line) => lineView(line, context));

  const sections: ShoppingSection[] = [...stores, null]
    .map((store) => ({
      store,
      lines: lines.filter((line) => line.storeId === (store?.id ?? null)),
    }))
    .filter((section) => section.lines.length > 0);

  return {
    lines,
    sections,
    remainingCount: lines.filter((line) => !line.checked && !line.notUrgent)
      .length,
    notUrgentCount: lines.filter((line) => line.notUrgent).length,
  };
}

/** Time order of the rows not sent yet: after every row the server has. */
const UNSENT = Number.MAX_SAFE_INTEGER / 2;

/**
 * The articles ever typed by hand, merged by label, the most often added
 * first, then the most recent (ticket #139): see `rememberItems`. A row not
 * sent yet is newer than every row sent, in the order of the queue.
 */
export function selectRememberedItems(snapshot: Snapshot): RememberedItem[] {
  return rememberItems(snapshot.shoppingItems, (item) =>
    item.createdAt !== null
      ? Date.parse(item.createdAt)
      : UNSENT + (snapshot.pending.get(item.id) ?? 0),
  );
}
