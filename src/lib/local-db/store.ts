/**
 * Write API of the screens: one function per gesture of the household.
 *
 * Every function runs in one transaction that changes the rows and queues the
 * matching mutations (see ./write). Screens never touch Dexie: they call the
 * store returned by `useLocalStore` and read through the hooks of ./hooks.
 *
 * Deletions are logical and do not cascade: the children of a deleted row
 * stay as they are, and the reads leave them out.
 */
import { pickCategoryColor } from "@/lib/model/categories";
import type { Course } from "@/lib/model/courses";
import { toCivilDate, type CivilDate } from "@/lib/model/dates";
import {
  householdSettingsId,
  mealRemarkId,
  newId,
  plannedShoppingItemId,
  regularItemId,
  shoppingDishId,
  shoppingOrderId,
  shoppingPlaceId,
  type MealSlot,
} from "@/lib/model/ids";
import { normalizeLabel } from "@/lib/model/labels";
import { isSameArticle } from "@/lib/model/merged-dishes";
import { DEFAULT_PLAN_LENGTH, type PlanLength } from "@/lib/model/plan-length";
import { assignPositions } from "@/lib/model/positions";
import {
  joinStates,
  isNotUrgent,
  isRemoved,
  placeOf,
  type ShoppingLineSource,
} from "@/lib/model/shopping-list";
import {
  isLiveOriginal,
  type CategoryColor,
  type CategoryIcon,
  type Fields,
  type RegularItem,
  type ShoppingItem,
} from "@/lib/model/schema";
import type { TableName } from "@/lib/model/tables";

import {
  addCategory,
  removeCategory,
  removeDish,
  removeDishes,
  setCourse,
  undoBulk,
  type BulkChange,
  type BulkResult,
} from "./bulk";
import type { LocalDb } from "./db";
import { changeDish, createDish, linkCategory } from "./dish-save";
import { mergeDishes, undoMerge, type DishMerge } from "./merge";
import {
  addDishToMeal,
  moveMeal,
  removeDishFromMeal,
  undoMealMove,
  type MealMove,
} from "./meals";
import { forgetRegularChecks } from "./meta";
import { regularItemRoots, type DishView } from "./queries";
import { NO_MENTION } from "./resolve";
import {
  RowNotFoundError,
  write,
  type Changes,
  type Seen,
  type WriteContext,
  type WriteOptions,
} from "./write";

export interface CategoryInput {
  label: string;
  color?: CategoryColor;
  icon?: CategoryIcon | null;
}

export interface CategoryChanges {
  label?: string;
  color?: CategoryColor;
  icon?: CategoryIcon | null;
}

export interface DishIngredientInput {
  /** Identifier of an existing line; leave out for a new line. */
  id?: string;
  label: string;
  defaultStoreId: string | null;
}

export interface DishInput {
  /** Identifier of the dish to change; leave out to create one. */
  id?: string;
  name: string;
  /**
   * Link to its recipe, an http(s) address (`parseRecipeUrlInput`); null
   * removes it. Left out, a change keeps the link the dish has.
   */
  recipeUrl?: string | null;
  /** Starter, main or dessert. Left out, a new dish is a main and a change
   * keeps the course the dish has. */
  course?: Course;
  /**
   * Usual store of the dish when it has no ingredient (ticket #124); null:
   * none. Left out, a change keeps the store the dish has.
   */
  defaultStoreId?: string | null;
  categoryIds: string[];
  /** Every line of the dish, in display order. */
  ingredients: DishIngredientInput[];
}

/**
 * Some fields of a dish, changed one at a time from a cell of the table: the
 * fields left out, its other categories and its ingredients are not written.
 */
export interface DishChanges {
  name?: string;
  /** An http(s) address (`parseRecipeUrlInput`); null removes the link. */
  recipeUrl?: string | null;
  course?: Course;
  /** Categories to put on the dish; it keeps those it has. */
  addCategoryIds?: string[];
  /** Categories to take off the dish; it keeps the others. */
  removeCategoryIds?: string[];
}

export interface MealRef {
  date: CivilDate;
  slot: MealSlot;
}

/** What a gesture on a line of the shopping list applies to. */
export interface ShoppingLineRef {
  sources: ShoppingLineSource[];
}

/**
 * What « Supprimer l'article » wrote on a line (ticket #159), for its
 * « Annuler »: the sources of the menu it marked taken out, and the articles
 * typed by hand it deleted.
 */
export interface RemovedLine {
  marked: Exclude<ShoppingLineSource, { kind: "manual" }>[];
  deleted: string[];
}

/** What « Vider » took out of a store (ticket #162), for its « Annuler ». */
export interface ClearedLines extends RemovedLine {
  /** How many lines it took out. */
  count: number;
}

/**
 * The places a gesture on the order of a store changed, as they were before
 * it, by `normalizeLabel` of the label: null, no place. What « Annuler »
 * puts back (`restorePlaces`).
 */
export type PlacesBefore = ReadonlyMap<string, number | null>;

/**
 * A row as the form that changes it showed it (ticket #190). The change is
 * sent as that of someone who knew nothing later: made on both sides, it
 * gives a conflict to sort. A row deleted meanwhile comes back with it.
 */
export type Opened = { seen: Seen };

export interface LocalStore {
  categories: {
    /**
     * Without a color, the category gets the hue the fewest categories use;
     * without an icon, none.
     */
    create(input: CategoryInput): Promise<string>;
    rename(id: string, label: string): Promise<void>;
    /** Changes the name, the hue or the pictogram (null: none). */
    update(
      id: string,
      changes: CategoryChanges,
      opened?: Opened,
    ): Promise<void>;
    /**
     * The dishes keep their other categories; no dish is deleted. `opened`:
     * the category as the question asked before showed it.
     */
    remove(id: string, opened?: Opened): Promise<void>;
  };
  stores: {
    /** Added after the last store. */
    create(input: { label: string }): Promise<string>;
    rename(id: string, label: string, opened?: Opened): Promise<void>;
    /** Moves a store to `index` in the list returned by `useStores`. */
    move(id: string, index: number): Promise<void>;
    /**
     * Its ingredients and articles show as "without store". `opened`: the
     * store as the question asked before showed it.
     */
    remove(id: string, opened?: Opened): Promise<void>;
    /**
     * Chooses where the planned dishes without ingredient go in the shopping
     * list (ticket #101); null: no default store. The list stays computed:
     * no line is written.
     */
    setDefault(id: string | null): Promise<void>;
  };
  /** What the household buys again and again (ticket #164). */
  regularItems: {
    /**
     * Added at the end. An article of this name deleted before comes back,
     * with the store given. Returns its id, or null when a live one already
     * has the name (`normalizeLabel`): nothing is written then.
     */
    create(input: {
      label: string;
      storeId: string | null;
    }): Promise<string | null>;
    /**
     * Changes the name or the store (null: « Sans magasin »). Returns false,
     * and writes nothing, when the new name is that of another one. An
     * article that keeps its name is never refused, even if two of them have
     * it (renamed here, created there).
     */
    update(
      id: string,
      changes: { label?: string; storeId?: string | null },
      opened?: Opened,
    ): Promise<boolean>;
    /** Moves one to `index` in the list returned by `useRegularItems`. */
    move(id: string, index: number): Promise<void>;
    remove(id: string): Promise<void>;
    /**
     * Puts back one deleted, as it was: the « Annuler » of a deletion.
     * Returns false, and writes nothing, if another one took its name
     * meanwhile.
     */
    restore(id: string): Promise<boolean>;
  };
  settings: {
    /**
     * Chooses how many days the planned period lasts, for every device
     * (ticket #127). The list stays computed: no line is written, and no
     * meal is deleted when the period gets shorter.
     */
    setPlanLength(length: PlanLength): Promise<void>;
  };
  dishes: {
    /**
     * Creates or changes a dish with its categories and ingredients, as the
     * dish form saves it: in one gesture. Lines left out are deleted.
     * `opened`: the dish as the form showed it. Only what differs from it is
     * written, as someone who knew nothing later: what the other device
     * changed meanwhile stays, or gives a conflict to sort (ticket #190).
     */
    save(input: DishInput, opened?: DishView): Promise<string>;
    /**
     * Changes only the fields given, with the same writes as `save`: what
     * is left out is not written, a value equal to the one stored writes
     * nothing and queues no mutation. Returns whether anything changed.
     * Refused (`RowNotFoundError`) for a dish deleted meanwhile, unless
     * `opened`, the dish as the cell showed it, is given: it comes back.
     */
    change(
      id: string,
      changes: DishChanges,
      opened?: DishView,
    ): Promise<boolean>;
    /**
     * Deletes a dish and takes it out of the meals from `today` on. Past
     * meals keep it. `opened`: the dish as the form showed it; changed by the
     * other device since, it is kept, with a conflict to sort.
     */
    remove(
      id: string,
      options?: { today?: CivilDate; opened?: DishView },
    ): Promise<void>;
    /**
     * Bulk actions of the table (ticket #107), each in one gesture. Dishes
     * deleted meanwhile and dishes that would not change are left out; the
     * result says how many changed and what, for `undo`.
     */
    addCategory(dishIds: string[], categoryId: string): Promise<BulkResult>;
    removeCategory(dishIds: string[], categoryId: string): Promise<BulkResult>;
    setCourse(dishIds: string[], course: Course): Promise<BulkResult>;
    /** Deletes each dish as `remove` does. */
    removeMany(
      dishIds: string[],
      options?: { today?: CivilDate },
    ): Promise<BulkResult>;
    /**
     * « Annuler » of a bulk action: puts back the values it changed, where
     * they have not changed since.
     */
    undo(changes: BulkChange[]): Promise<void>;
    /**
     * Merges a dish into another, kept as it is: the meals of the first, past
     * and to come, become meals of the second (ticket #275). `opened`: the
     * dish given up as the household saw it; changed by the other device
     * since, it comes back with a conflict to sort. `null` when one of them
     * is no longer there: nothing is written.
     */
    merge(
      dishId: string,
      keptId: string,
      opened?: DishView,
    ): Promise<DishMerge | null>;
    /** « Annuler » of a merge: everything is back as it was. */
    undoMerge(merge: DishMerge): Promise<void>;
  };
  meals: {
    /**
     * Adds dishes to a meal. A dish already in the meal is left alone; one
     * that was taken out comes back (this is also how a removal is undone).
     */
    addDishes(meal: MealRef, dishIds: string[]): Promise<void>;
    removeDish(meal: MealRef, dishId: string): Promise<void>;
    /**
     * Moves everything a meal holds to another one (ticket #180), and what
     * that one holds, if anything, to the first. The state of the articles
     * in the shopping list follows. Null when there is nothing to move.
     */
    move(from: MealRef, to: MealRef): Promise<MealMove | null>;
    /** Puts both meals back as they were: the "Annuler" of a move. */
    undoMove(move: MealMove): Promise<void>;
    /** Adds a free text entry to a meal ("Restaurant"). Returns its id. */
    addNote(meal: MealRef, label: string): Promise<string>;
    /** Corrects the text of a free text entry. */
    renameNote(id: string, label: string, opened?: Opened): Promise<void>;
    /** Takes a free text entry out of its meal. */
    removeNote(id: string): Promise<void>;
    /** Puts back an entry taken out: the "Annuler" of a removal. */
    restoreNote(id: string): Promise<void>;
    /**
     * Writes the note of a meal that has none (ticket #179), and returns its
     * id. A note taken out of this meal comes back with the new text, without
     * an old conflict mention.
     */
    addRemark(meal: MealRef, label: string): Promise<string>;
    /** Corrects a note; taken out meanwhile, it comes back. */
    changeRemark(id: string, label: string): Promise<void>;
    /** Takes the note of a meal out. */
    removeRemark(id: string): Promise<void>;
    /** Puts back a note taken out: the "Annuler" of a removal. */
    restoreRemark(id: string): Promise<void>;
  };
  shopping: {
    /** Adds an article typed by hand. */
    addItem(input: { label: string; storeId: string | null }): Promise<string>;
    /**
     * Adds articles in one go, all to the same store: an imported list
     * (ticket #136). All or none. Returns their ids, in the same order.
     */
    addItems(labels: string[], storeId: string | null): Promise<string[]>;
    /**
     * Adds the regular items missing at home (ticket #164), each to its own
     * store, in one go and in this order, one per name, and forgets what was
     * ticked. They are articles typed by hand like the others, and nothing
     * that is already in the list is written: a line taken or « pas urgent »
     * is to buy again because an article joins it, and `removeItems` puts it
     * back as it was. Returns their ids.
     */
    addRegularItems(
      items: { label: string; storeId: string | null }[],
    ): Promise<string[]>;
    /** Changes an article typed by hand. */
    updateItem(
      id: string,
      changes: { label?: string; storeId?: string | null },
      opened?: Opened,
    ): Promise<void>;
    /** Deletes an article typed by hand. */
    removeItem(id: string): Promise<void>;
    /** Deletes articles typed by hand in one go: the "Annuler" of an import. */
    removeItems(ids: string[]): Promise<void>;
    /**
     * Puts back an article typed by hand, as it was: the "Annuler" of a
     * deletion. The deletion is logical, so the row kept its label, store
     * and state.
     */
    restoreItem(id: string): Promise<void>;
    /**
     * « Supprimer l'article » on any line (ticket #159), in one go, for every
     * source it has now, the taken ones included: an article of the menu is
     * marked taken out of the list (the menu is not touched), an article
     * typed by hand is deleted. Returns what was written, for « Annuler ».
     */
    removeLine(line: ShoppingLineRef): Promise<RemovedLine>;
    /**
     * « Vider » (ticket #162): does what `removeLine` does to each of these
     * lines, the taken ones of a store, all in one go. A line that is no
     * longer taken whole when it is written (unchecked by a sync meanwhile)
     * is left as it is. Returns what was written, for one « Annuler »
     * (`restoreLine`).
     */
    clearTaken(lines: ShoppingLineRef[]): Promise<ClearedLines>;
    /**
     * The « Annuler » of `removeLine` and of `clearTaken`: an ordinary write,
     * later than the removal. A check or « pas urgent » made elsewhere
     * meanwhile stays.
     */
    restoreLine(removed: RemovedLine): Promise<void>;
    /** Checks or unchecks a line: every article it stands for. */
    setChecked(line: ShoppingLineRef, checked: boolean): Promise<void>;
    /**
     * Moves a line to another store (null: no store) for this occurrence,
     * without changing the default store of the ingredients.
     */
    moveToStore(line: ShoppingLineRef, storeId: string | null): Promise<void>;
    /**
     * « Passer en pas urgent » (true), for this list: every article of the
     * line still to buy; « Remettre à acheter » (false): every one marked.
     * The mark falls by itself at the purchase (`isNotUrgent`).
     */
    setNotUrgent(line: ShoppingLineRef, notUrgent: boolean): Promise<void>;
    /**
     * Puts the lines of a store (null: « Sans magasin ») in the order of
     * `labels`: every line shown in it, the taken ones included, as the
     * household arranged them (ticket #138). In the same transaction, a line
     * without a place gets one: after the gesture, the order shown is the
     * order written. Only the places that change are written, most often
     * one. Returns them as they were, for « Annuler ».
     */
    placeLines(storeId: string | null, labels: string[]): Promise<PlacesBefore>;
    /**
     * Puts places back as they were: the « Annuler » of « Terminé », for
     * every place the ranging of this time changed. An ordinary write: a
     * place another device chose meanwhile, and that this one did not
     * touch, stays.
     */
    restorePlaces(storeId: string | null, before: PlacesBefore): Promise<void>;
    /**
     * « Revenir à l'ordre d'ajout »: one write, whatever the number of
     * places; they no longer count. Returns the time of the previous one,
     * for « Annuler » (`restoreOrder`).
     */
    resetOrder(storeId: string | null): Promise<string | null>;
    /** Puts back the order of before a `resetOrder`: its « Annuler ». */
    restoreOrder(storeId: string | null, resetAt: string | null): Promise<void>;
  };
}

const byPosition = (a: { position: number }, b: { position: number }) =>
  a.position - b.position;

const isLive = (row: { deletedAt: string | null }) => row.deletedAt === null;

/** Whether a live regular item other than `ownId` has this name. */
function hasRegularItem(
  items: readonly RegularItem[],
  labelKey: string,
  ownId?: string,
): boolean {
  return items.some(
    (item) =>
      isLive(item) &&
      item.id !== ownId &&
      normalizeLabel(item.label) === labelKey,
  );
}

/** Creates an article typed by hand, to buy. Returns its id. */
async function createManualItem(
  tx: WriteContext,
  label: string,
  storeId: string | null,
): Promise<string> {
  const id = newId();
  await tx.create("shoppingItems", id, {
    kind: "manual",
    label,
    mealDishId: null,
    dishIngredientId: null,
    storeId,
    storeOverridden: false,
    checked: false,
    checkedAt: null,
    notUrgent: null,
    notUrgentAt: null,
    removed: null,
    removedAt: null,
  });
  return id;
}

type PlannedSource = Extract<ShoppingLineSource, { kind: "planned" }>;

/**
 * The state of an article of the menu: its row, and what the list shows of
 * it, which counts what was done on the same article of a dish merged into
 * this one (`joinStates`, ticket #275).
 */
async function plannedStateOf(tx: WriteContext, source: PlannedSource) {
  const { mealDishId, dishIngredientId } = source;
  const row = await tx.get(
    "shoppingItems",
    plannedShoppingItemId(mealDishId, dishIngredientId),
  );
  const ingredient = await tx.get("dishIngredients", dishIngredientId);
  const others: ShoppingItem[] = [];
  if (ingredient !== undefined) {
    for (const state of await tx.where(
      "shoppingItems",
      "mealDishId",
      mealDishId,
    )) {
      if (!isLiveOriginal(state) || state.dishIngredientId === null) continue;
      const other = await tx.get("dishIngredients", state.dishIngredientId);
      if (other !== undefined && isSameArticle(ingredient, other)) {
        others.push(state);
      }
    }
  }
  const own = row !== undefined && isLive(row) ? row : undefined;
  return { row, shown: joinStates(own, others) };
}

/** Creates the planned row of a list occurrence, or changes the existing one. */
async function writePlannedItem(
  tx: WriteContext,
  source: PlannedSource,
  changes: { checked: boolean } | { storeId: string | null },
): Promise<void> {
  const id = plannedShoppingItemId(source.mealDishId, source.dishIngredientId);
  const { row: current, shown } = await plannedStateOf(tx, source);
  const checkedAt = "checked" in changes ? { checkedAt: tx.now } : {};
  const moved = "storeId" in changes ? { storeOverridden: true } : {};

  if (current === undefined) {
    // Nothing to remember for an article that was never touched.
    if ("checked" in changes && (shown?.checked ?? false) === changes.checked) {
      return;
    }
    await tx.create("shoppingItems", id, {
      kind: "planned",
      label: null,
      mealDishId: source.mealDishId,
      dishIngredientId: source.dishIngredientId,
      // Where the list shows it.
      storeId: shown?.storeId ?? null,
      storeOverridden: shown?.storeOverridden ?? false,
      checked: false,
      checkedAt: null,
      // Null: says nothing of a mark set on another device (ticket #138).
      notUrgent: null,
      notUrgentAt: null,
      removed: null,
      removedAt: null,
      ...changes,
      ...checkedAt,
      ...moved,
    });
    return;
  }
  if ("checked" in changes && (shown ?? current).checked === changes.checked) {
    return;
  }
  await tx.update("shoppingItems", id, {
    ...changes,
    ...checkedAt,
    ...moved,
    deletedAt: null,
  });
}

/** The default store of the household, if it is still there (ticket #101). */
async function defaultStoreOf(tx: WriteContext): Promise<string | null> {
  const settings = await tx.get("householdSettings", householdSettingsId());
  const id = settings?.deletedAt === null ? settings.defaultStoreId : null;
  if (id === null) return null;
  const store = await tx.get("stores", id);
  return store !== undefined && store.deletedAt === null ? id : null;
}

/**
 * Usual store of a dish without ingredient: its own if it is still there
 * (ticket #124), else the default store of the household.
 */
async function usualStoreOf(
  tx: WriteContext,
  dishId: string,
): Promise<string | null> {
  const dish = await tx.get("dishes", dishId);
  const own = dish?.defaultStoreId ?? null;
  if (own !== null) {
    const store = await tx.get("stores", own);
    if (store !== undefined && store.deletedAt === null) return own;
  }
  return defaultStoreOf(tx);
}

/**
 * Creates the state of a planned dish without ingredient in the list, or
 * changes the existing one (ticket #91): same rules as a planned item. Put
 * back in its usual store (`usualStoreOf`), it follows that store again
 * (ticket #101); put anywhere else, « Sans magasin » included, it stays.
 */
async function writeDishItem(
  tx: WriteContext,
  source: Extract<ShoppingLineSource, { kind: "dish" }>,
  changes: { checked: boolean } | { storeId: string | null },
): Promise<void> {
  const id = shoppingDishId(source.mealDishId);
  const current = await tx.get("shoppingDishes", id);
  let wanted: Partial<Fields["shoppingDishes"]>;
  if ("checked" in changes) {
    wanted = { checked: changes.checked, checkedAt: tx.now };
  } else {
    const usual = changes.storeId === (await usualStoreOf(tx, source.dishId));
    wanted = usual
      ? { storeId: null, storeOverridden: false }
      : { storeId: changes.storeId, storeOverridden: true };
  }

  if (current === undefined) {
    // Nothing to remember for a line that was never touched.
    if ("checked" in changes && !changes.checked) return;
    if (wanted.storeOverridden === false) return;
    await tx.create("shoppingDishes", id, {
      mealDishId: source.mealDishId,
      storeId: null,
      storeOverridden: false,
      checked: false,
      checkedAt: null,
      notUrgent: null,
      notUrgentAt: null,
      removed: null,
      removedAt: null,
      ...wanted,
    });
    return;
  }
  if ("checked" in changes && current.checked === changes.checked) return;
  if (
    "storeId" in changes &&
    current.storeId === wanted.storeId &&
    current.storeOverridden === wanted.storeOverridden
  ) {
    return;
  }
  await tx.update("shoppingDishes", id, { ...wanted, deletedAt: null });
}

/** The place of a label in a store, as it counts now; null: none. */
async function readPlaces(tx: WriteContext, storeId: string | null) {
  const order = await tx.get("shoppingOrders", shoppingOrderId(storeId));
  const places = (await tx.all("shoppingPlaces")).filter(
    (place) => place.storeId === storeId,
  );
  return {
    order,
    byKey: new Map(places.map((place) => [place.labelKey, place])),
    positionOf: (labelKey: string) =>
      placeOf(
        places.find((place) => place.labelKey === labelKey),
        order,
      ),
  };
}

/** Writes the place of a label in a store, creating its row if need be. */
async function writePlace(
  tx: WriteContext,
  storeId: string | null,
  labelKey: string,
  position: number | null,
): Promise<void> {
  const id = shoppingPlaceId(storeId, labelKey);
  const current = await tx.get("shoppingPlaces", id);
  if (current === undefined) {
    if (position === null) return;
    await tx.create("shoppingPlaces", id, {
      storeId,
      labelKey,
      position,
      positionChosenAt: tx.now,
    });
    return;
  }
  await tx.update("shoppingPlaces", id, {
    position,
    positionChosenAt: tx.now,
    deletedAt: null,
  });
}

/** The marks of a state of the list, each with the time of its gesture. */
type SourceMark =
  | { notUrgent: boolean; notUrgentAt: string }
  | { removed: boolean; removedAt: string };

/** The state of a planned article never touched: no mark at all. */
const UNMARKED = {
  storeOverridden: false,
  checked: false,
  checkedAt: null,
  notUrgent: null,
  notUrgentAt: null,
  removed: null,
  removedAt: null,
} as const;

/**
 * Writes a mark on one source of a line: « pas urgent » (ticket #138), or
 * taken out of the list (ticket #159). The state of an article of the menu
 * is created the first time, like a check does, if `create`.
 */
async function writeMark(
  tx: WriteContext,
  source: ShoppingLineSource,
  mark: SourceMark,
  create: boolean,
): Promise<void> {
  if (source.kind === "manual") {
    const item = await tx.get("shoppingItems", source.itemId);
    if (item !== undefined) await tx.update("shoppingItems", item.id, mark);
    return;
  }
  if (source.kind === "dish") {
    const id = shoppingDishId(source.mealDishId);
    const current = await tx.get("shoppingDishes", id);
    if (current !== undefined) {
      await tx.update("shoppingDishes", id, { ...mark, deletedAt: null });
    } else if (create) {
      await tx.create("shoppingDishes", id, {
        mealDishId: source.mealDishId,
        storeId: null,
        ...UNMARKED,
        ...mark,
      });
    }
    return;
  }
  const id = plannedShoppingItemId(source.mealDishId, source.dishIngredientId);
  const { row: current, shown } = await plannedStateOf(tx, source);
  if (current !== undefined) {
    await tx.update("shoppingItems", id, { ...mark, deletedAt: null });
  } else if (create || shown !== undefined) {
    await tx.create("shoppingItems", id, {
      kind: "planned",
      label: null,
      mealDishId: source.mealDishId,
      dishIngredientId: source.dishIngredientId,
      ...UNMARKED,
      storeId: shown?.storeId ?? null,
      storeOverridden: shown?.storeOverridden ?? false,
      ...mark,
    });
  }
}

/** The state of a source of the list, if it has one. */
async function stateOf(tx: WriteContext, source: ShoppingLineSource) {
  if (source.kind === "dish") {
    return tx.get("shoppingDishes", shoppingDishId(source.mealDishId));
  }
  if (source.kind === "manual") return tx.get("shoppingItems", source.itemId);
  const { row, shown } = await plannedStateOf(tx, source);
  return shown ?? row;
}

/**
 * Takes sources out of the list (ticket #159): an article of the menu is
 * marked, an article typed by hand is deleted.
 */
async function removeSources(
  tx: WriteContext,
  sources: ShoppingLineSource[],
): Promise<RemovedLine> {
  const removed: RemovedLine = { marked: [], deleted: [] };
  for (const source of sources) {
    if (source.kind === "manual") {
      // Already deleted elsewhere: « Annuler » must not bring it back.
      if (await tx.remove("shoppingItems", source.itemId)) {
        removed.deleted.push(source.itemId);
      }
      continue;
    }
    await writeMark(tx, source, { removed: true, removedAt: tx.now }, true);
    removed.marked.push(source);
  }
  return removed;
}

/**
 * The sources of a line still in the list, if all of them are taken; none
 * otherwise. Read again when « Vider » writes (ticket #162): a source
 * already out of the list is left alone, so that « Annuler » does not bring
 * it back.
 */
async function takenSources(
  tx: WriteContext,
  sources: ShoppingLineSource[],
): Promise<ShoppingLineSource[]> {
  const taken: ShoppingLineSource[] = [];
  for (const source of sources) {
    const row = await stateOf(tx, source);
    // A deleted state is one never touched; a deleted article is gone.
    const state = row !== undefined && isLive(row) ? row : undefined;
    if (source.kind === "manual" ? state === undefined : isRemoved(state)) {
      continue;
    }
    if (state?.checked !== true) return [];
    taken.push(source);
  }
  return taken;
}

/**
 * The row that takes the note of a meal: the note it has (received from
 * another device a moment ago), else its first identifier that no note of
 * another meal holds, whose row may exist, taken out. A note moved elsewhere
 * keeps its identifier (`mealRemarkId`), deleted there or not: writing in it
 * would take it away from its meal, or from an « Annuler ».
 */
async function remarkRowOf(
  tx: WriteContext,
  { date, slot }: MealRef,
): Promise<{ id: string; exists: boolean }> {
  const current = (await tx.where("mealRemarks", "date", date)).find(
    (row) => row.slot === slot && isLive(row) && row.conflictOf === null,
  );
  if (current !== undefined) return { id: current.id, exists: true };
  for (let rank = 0; ; rank += 1) {
    const id = mealRemarkId(date, slot, rank);
    const row = await tx.get("mealRemarks", id);
    if (row === undefined) return { id, exists: false };
    if (row.date === date && row.slot === slot) return { id, exists: true };
  }
}

/** The text of a note. Taken out, it comes back as a new one. */
async function writeRemark(
  tx: WriteContext,
  id: string,
  label: string,
): Promise<void> {
  const row = await tx.get("mealRemarks", id);
  if (row === undefined) throw new RowNotFoundError("mealRemarks", id);
  await tx.update("mealRemarks", id, {
    label,
    // As a new one: a conflict it had when it was taken out is over.
    ...(isLive(row) ? {} : { deletedAt: null, ...NO_MENTION }),
  });
}

/** A row the form of a dish did not show arrived after it was opened. */
const openedDish = ({ seen }: DishView): Opened => ({
  seen: {
    cursor: seen.cursor,
    versionOf: (rowId, fields) => seen.versionOf(rowId, fields) ?? seen.cursor,
  },
});

export function createLocalStore(
  db: LocalDb,
  options: WriteOptions = {},
): LocalStore {
  const run = <Result>(
    gesture: (tx: WriteContext) => Promise<Result>,
    opened?: Opened,
  ) => write(db, gesture, opened ? { ...options, seen: opened.seen } : options);
  /**
   * Changes one row. From a form (`opened`), what was changed there is kept,
   * in a row deleted meanwhile too: it comes back.
   */
  const correct = <Table extends TableName>(
    tx: WriteContext,
    table: Table,
    id: string,
    changes: Partial<Fields[Table]>,
    opened: Opened | undefined,
  ) =>
    tx.update(table, id, {
      ...changes,
      ...(opened ? { deletedAt: null } : {}),
    } as Changes<Table>);

  return {
    categories: {
      create: ({ label, color, icon = null }) =>
        run(async (tx) => {
          const id = newId();
          const used = (await tx.all("categories"))
            .filter(isLive)
            .map((category) => category.color);
          await tx.create("categories", id, {
            label,
            color: color ?? pickCategoryColor(used),
            icon,
          });
          return id;
        }),
      rename: (id, label) =>
        run(async (tx) => {
          await tx.update("categories", id, { label });
        }),
      update: (id, changes, opened) =>
        run(async (tx) => {
          await correct(tx, "categories", id, changes, opened);
        }, opened),
      remove: (id, opened) =>
        run(async (tx) => {
          await tx.remove("categories", id);
        }, opened),
    },

    stores: {
      create: ({ label }) =>
        run(async (tx) => {
          const last = (await tx.all("stores"))
            .filter(isLive)
            .reduce((max, store) => Math.max(max, store.position), 0);
          const id = newId();
          await tx.create("stores", id, { label, position: last + 1 });
          return id;
        }),
      rename: (id, label, opened) =>
        run(async (tx) => {
          await correct(tx, "stores", id, { label }, opened);
        }, opened),
      move: (id, index) =>
        run(async (tx) => {
          const others = (await tx.all("stores"))
            .filter((store) => isLive(store) && store.id !== id)
            .sort(byPosition);
          const target = Math.max(0, Math.min(index, others.length));
          const order = [
            ...others.slice(0, target),
            { id, position: null },
            ...others.slice(target),
          ];
          const position = assignPositions(order).get(id)!;
          await tx.update("stores", id, { position });
        }),
      remove: (id, opened) =>
        run(async (tx) => {
          await tx.remove("stores", id);
        }, opened),
      setDefault: (storeId) =>
        run(async (tx) => {
          const id = householdSettingsId();
          const current = await tx.get("householdSettings", id);
          const fields = {
            defaultStoreId: storeId,
            defaultStoreChosenAt: tx.now,
          };
          if (current === undefined) {
            // The length left empty: the server keeps the household's.
            if (storeId !== null)
              await tx.create("householdSettings", id, {
                ...fields,
                planLength: null,
                planLengthChosenAt: null,
              });
            return;
          }
          if (current.defaultStoreId === storeId) return;
          await tx.update("householdSettings", id, fields);
        }),
    },

    regularItems: {
      create: ({ label, storeId }) =>
        run(async (tx) => {
          const items = await tx.all("regularItems");
          const labelKey = normalizeLabel(label);
          if (hasRegularItem(items, labelKey)) return null;
          const last = items
            .filter(isLive)
            .reduce((max, item) => Math.max(max, item.position), 0);
          const fields = {
            label,
            storeId,
            position: last + 1,
            positionChosenAt: tx.now,
          };
          const id = regularItemId(labelKey);
          const current = items.find((item) => item.id === id);
          if (current !== undefined && !isLive(current)) {
            // As a new one: a conflict it had when it was deleted is over.
            await tx.update("regularItems", id, {
              ...fields,
              deletedAt: null,
              ...NO_MENTION,
            });
            return id;
          }
          // The identifier of this name is that of an article renamed since:
          // the new one gets another.
          const freeId = current === undefined ? id : newId();
          await tx.create("regularItems", freeId, fields);
          return freeId;
        }),
      update: (id, changes, opened) =>
        run(async (tx) => {
          if (changes.label !== undefined) {
            const items = await tx.all("regularItems");
            const own = items.find((item) => item.id === id);
            const labelKey = normalizeLabel(changes.label);
            if (
              own !== undefined &&
              normalizeLabel(own.label) !== labelKey &&
              hasRegularItem(items, labelKey, id)
            ) {
              return false;
            }
          }
          await correct(tx, "regularItems", id, changes, opened);
          return true;
        }, opened),
      move: (id, index) =>
        run(async (tx) => {
          const items = regularItemRoots(await tx.all("regularItems"));
          const others = items.filter((item) => item.id !== id);
          if (others.length === items.length) return;
          const target = Math.max(0, Math.min(index, others.length));
          const order = [
            ...others.slice(0, target),
            { id, position: null },
            ...others.slice(target),
          ];
          const positions = assignPositions(order);
          // Most often one. Two articles at the same position (created on
          // two devices at the same time) are told apart here.
          for (const item of items) {
            const position = positions.get(item.id)!;
            if (position === item.position) continue;
            await tx.update("regularItems", item.id, {
              position,
              positionChosenAt: tx.now,
            });
          }
        }),
      remove: (id) =>
        run(async (tx) => {
          await tx.remove("regularItems", id);
        }),
      restore: (id) =>
        run(async (tx) => {
          const items = await tx.all("regularItems");
          const item = items.find((row) => row.id === id);
          if (item === undefined) return false;
          if (isLive(item)) return true;
          // Its own versions still to be sorted may have its name.
          const others = items.filter((row) => row.conflictOf !== id);
          if (hasRegularItem(others, normalizeLabel(item.label), id)) {
            return false;
          }
          await tx.update("regularItems", id, { deletedAt: null });
          return true;
        }),
    },

    settings: {
      setPlanLength: (length) =>
        run(async (tx) => {
          const id = householdSettingsId();
          const current = await tx.get("householdSettings", id);
          // The stored length, not the one read: choosing 14 over a 15 of
          // before writes 14 (ticket #152).
          if ((current?.planLength ?? DEFAULT_PLAN_LENGTH) === length) return;
          const fields = { planLength: length, planLengthChosenAt: tx.now };
          if (current === undefined) {
            // The store left empty: the server keeps the household's.
            await tx.create("householdSettings", id, {
              defaultStoreId: null,
              defaultStoreChosenAt: null,
              ...fields,
            });
            return;
          }
          await tx.update("householdSettings", id, fields);
        }),
    },

    dishes: {
      save: (input, opened) => {
        const { id } = input;
        if (id === undefined) return run((tx) => createDish(tx, input));
        return run(
          (tx) => changeDish(tx, id, input, opened),
          opened && openedDish(opened),
        );
      },

      change: (id, changes, opened) =>
        run(
          async (tx) => {
            const dish = await tx.get("dishes", id);
            if (dish === undefined || (!opened && !isLive(dish))) {
              throw new RowNotFoundError("dishes", id);
            }
            const { name, recipeUrl, course } = changes;
            const { addCategoryIds = [], removeCategoryIds = [] } = changes;
            const fields = {
              ...(name === undefined ? {} : { name }),
              ...(recipeUrl === undefined ? {} : { recipeUrl }),
              ...(course === undefined ? {} : { course }),
            };
            // Taking a category off is no reason to bring a dish back.
            const revives =
              Object.keys(fields).length + addCategoryIds.length > 0;
            let changed = await tx.update("dishes", id, {
              ...fields,
              ...(revives ? { deletedAt: null } : {}),
            });
            if (addCategoryIds.length + removeCategoryIds.length > 0) {
              const links = await tx.where("dishCategories", "dishId", id);
              for (const categoryId of addCategoryIds) {
                if (await linkCategory(tx, links, id, categoryId))
                  changed = true;
              }
              for (const categoryId of removeCategoryIds) {
                const link = links.find(
                  (row) => row.categoryId === categoryId && isLive(row),
                );
                if (link && (await tx.remove("dishCategories", link.id))) {
                  changed = true;
                }
              }
            }
            return changed;
          },
          opened && openedDish(opened),
        ),

      remove: (id, { today = toCivilDate(new Date()), opened } = {}) =>
        write(
          db,
          async (tx) => {
            if ((await tx.get("dishes", id)) === undefined) {
              throw new RowNotFoundError("dishes", id);
            }
            await removeDish(tx, id, today);
          },
          {
            ...options,
            // The meals are as they are now: the question asked before
            // names them as they change.
            seen: opened?.seen,
          },
        ),
      addCategory: (dishIds, categoryId) =>
        run((tx) => addCategory(tx, dishIds, categoryId)),
      removeCategory: (dishIds, categoryId) =>
        run((tx) => removeCategory(tx, dishIds, categoryId)),
      setCourse: (dishIds, course) =>
        run((tx) => setCourse(tx, dishIds, course)),
      removeMany: (dishIds, { today = toCivilDate(new Date()) } = {}) =>
        run((tx) => removeDishes(tx, dishIds, today)),
      undo: (changes) => run((tx) => undoBulk(tx, changes)),
      merge: (dishId, keptId, opened) =>
        run(
          (tx) => mergeDishes(tx, dishId, keptId),
          opened && { seen: opened.seen },
        ),
      undoMerge: (merge) => run((tx) => undoMerge(tx, merge)),
    },

    meals: {
      addDishes: ({ date, slot }, dishIds) =>
        run(async (tx) => {
          for (const dishId of new Set(dishIds)) {
            await addDishToMeal(tx, { date, slot }, dishId);
          }
        }),
      removeDish: (meal, dishId) =>
        run((tx) => removeDishFromMeal(tx, meal, dishId)),
      move: (from, to) => run((tx) => moveMeal(tx, from, to)),
      undoMove: (move) => run((tx) => undoMealMove(tx, move)),
      addNote: ({ date, slot }, label) =>
        run(async (tx) => {
          const id = newId();
          await tx.create("mealNotes", id, { date, slot, label });
          return id;
        }),
      renameNote: (id, label, opened) =>
        run(async (tx) => {
          await correct(tx, "mealNotes", id, { label }, opened);
        }, opened),
      removeNote: (id) =>
        run(async (tx) => {
          await tx.remove("mealNotes", id);
        }),
      restoreNote: (id) =>
        run(async (tx) => {
          await tx.update("mealNotes", id, { deletedAt: null });
        }),
      addRemark: ({ date, slot }, label) =>
        run(async (tx) => {
          const { id, exists } = await remarkRowOf(tx, { date, slot });
          if (exists) await writeRemark(tx, id, label);
          else await tx.create("mealRemarks", id, { date, slot, label });
          return id;
        }),
      changeRemark: (id, label) => run((tx) => writeRemark(tx, id, label)),
      removeRemark: (id) =>
        run(async (tx) => {
          await tx.remove("mealRemarks", id);
        }),
      restoreRemark: (id) =>
        run(async (tx) => {
          await tx.update("mealRemarks", id, { deletedAt: null });
        }),
    },

    shopping: {
      addItem: ({ label, storeId }) =>
        run(async (tx) => {
          // At the end of its store by the order of addition (ticket #158),
          // without a place: a store arranged keeps its places.
          return createManualItem(tx, label, storeId);
        }),
      addItems: (labels, storeId) =>
        run(async (tx) => {
          const ids: string[] = [];
          for (const label of labels) {
            ids.push(await createManualItem(tx, label, storeId));
          }
          // In the order of the text, by the order of their creation
          // (ticket #158).
          return ids;
        }),
      addRegularItems: (items) =>
        run(async (tx) => {
          const ids: string[] = [];
          const names = new Set<string>();
          for (const { label, storeId } of items) {
            const labelKey = normalizeLabel(label);
            // Two regular items of one name: the first one counts.
            if (names.has(labelKey)) continue;
            names.add(labelKey);
            ids.push(await createManualItem(tx, label, storeId));
          }
          await forgetRegularChecks(db);
          return ids;
        }),
      updateItem: (id, changes, opened) =>
        run(async (tx) => {
          await correct(tx, "shoppingItems", id, changes, opened);
        }, opened),
      removeItem: (id) =>
        run(async (tx) => {
          await tx.remove("shoppingItems", id);
        }),
      removeItems: (ids) =>
        run(async (tx) => {
          for (const id of ids) await tx.remove("shoppingItems", id);
        }),
      restoreItem: (id) =>
        run(async (tx) => {
          await tx.update("shoppingItems", id, { deletedAt: null });
        }),
      removeLine: ({ sources }) => run((tx) => removeSources(tx, sources)),
      clearTaken: (lines) =>
        run(async (tx) => {
          const cleared: ClearedLines = { marked: [], deleted: [], count: 0 };
          for (const { sources } of lines) {
            const taken = await takenSources(tx, sources);
            if (taken.length === 0) continue;
            const { marked, deleted } = await removeSources(tx, taken);
            cleared.marked.push(...marked);
            cleared.deleted.push(...deleted);
            cleared.count += 1;
          }
          return cleared;
        }),
      restoreLine: ({ marked, deleted }) =>
        run(async (tx) => {
          for (const source of marked) {
            await writeMark(
              tx,
              source,
              { removed: false, removedAt: tx.now },
              false,
            );
          }
          for (const id of deleted) {
            await tx.update("shoppingItems", id, { deletedAt: null });
          }
        }),
      setChecked: ({ sources }, checked) =>
        run(async (tx) => {
          for (const source of sources) {
            if (source.kind === "planned") {
              await writePlannedItem(tx, source, { checked });
              continue;
            }
            if (source.kind === "dish") {
              await writeDishItem(tx, source, { checked });
              continue;
            }
            const item = await tx.get("shoppingItems", source.itemId);
            if (item !== undefined && item.checked !== checked) {
              await tx.update("shoppingItems", source.itemId, {
                checked,
                checkedAt: tx.now,
              });
            }
          }
        }),
      moveToStore: (line, storeId) =>
        run(async (tx) => {
          for (const source of line.sources) {
            if (source.kind === "planned") {
              await writePlannedItem(tx, source, { storeId });
            } else if (source.kind === "dish") {
              await writeDishItem(tx, source, { storeId });
            } else {
              await tx.update("shoppingItems", source.itemId, { storeId });
            }
          }
          // No place written: it takes its place there by when it was
          // added (ticket #158), or the one its label already has.
        }),
      setNotUrgent: ({ sources }, notUrgent) =>
        run(async (tx) => {
          for (const source of sources) {
            const state = await stateOf(tx, source);
            if (notUrgent) {
              // Taken: nothing to wait for, and the mark would fall anyway.
              if (state?.checked === true || isNotUrgent(state)) continue;
            } else if (state?.notUrgent !== true) {
              continue;
            }
            await writeMark(
              tx,
              source,
              { notUrgent, notUrgentAt: tx.now },
              notUrgent,
            );
          }
        }),
      placeLines: (storeId, labels) =>
        run(async (tx) => {
          const { positionOf } = await readPlaces(tx, storeId);
          const keys = [...new Set(labels.map(normalizeLabel))];
          const now = keys.map((id) => ({ id, position: positionOf(id) }));
          const assigned = assignPositions(now);
          const before = new Map<string, number | null>();
          for (const { id: labelKey, position } of now) {
            const wanted = assigned.get(labelKey)!;
            if (wanted === position) continue;
            before.set(labelKey, position);
            await writePlace(tx, storeId, labelKey, wanted);
          }
          return before;
        }),
      restorePlaces: (storeId, before) =>
        run(async (tx) => {
          const { positionOf } = await readPlaces(tx, storeId);
          for (const [labelKey, position] of before) {
            if (positionOf(labelKey) === position) continue;
            await writePlace(tx, storeId, labelKey, position);
          }
        }),
      resetOrder: (storeId) =>
        run(async (tx) => {
          const id = shoppingOrderId(storeId);
          const current = await tx.get("shoppingOrders", id);
          const reset = { resetAt: tx.now, resetChosenAt: tx.now };
          if (current === undefined) {
            await tx.create("shoppingOrders", id, { storeId, ...reset });
            return null;
          }
          await tx.update("shoppingOrders", id, { ...reset, deletedAt: null });
          return current.deletedAt === null ? current.resetAt : null;
        }),
      restoreOrder: (storeId, resetAt) =>
        run(async (tx) => {
          const id = shoppingOrderId(storeId);
          if ((await tx.get("shoppingOrders", id)) === undefined) return;
          await tx.update("shoppingOrders", id, {
            resetAt,
            resetChosenAt: tx.now,
          });
        }),
    },
  };
}
