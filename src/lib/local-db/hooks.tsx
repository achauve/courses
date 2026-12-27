"use client";

/**
 * What a screen needs from the local database: live reads and the store of
 * writes. A screen imports from this file only and never touches Dexie.
 *
 * Every read hook returns `undefined` until its first result, then a value
 * that follows the database: a write from this screen, from another tab or
 * from the sync engine re-renders the components that read what changed.
 *
 * The reads of the screens are shared and kept in memory (./shared-reads): a
 * screen opened after another has its values from its first render.
 */
import { liveQuery } from "dexie";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import type { CivilDate } from "@/lib/model/dates";
import type { RememberedItem } from "@/lib/model/item-memory";
import type { PlanLength } from "@/lib/model/plan-length";
import type { Store } from "@/lib/model/schema";
import type { TableName } from "@/lib/model/tables";

import {
  countConflicts,
  listConflicts,
  selectConflictKeys,
  selectConflicts,
  type Conflict,
} from "./conflicts";
import type { LocalDb } from "./db";
import { selectHistory, type History } from "./history";
import { getLocalDb } from "./instance";
import {
  markSessionRevoked,
  peekDeviceId,
  readAccount,
  readDeviceSettings,
  readMemberNames,
  readRegularChecks,
  readDeviceLock,
  readSignedOut,
  readUnreadableRows,
  storeAccount,
  storeDeviceSetting,
  storeRegularCheck,
  type Account,
  type DeviceLock,
  type SignedOut,
} from "./meta";
import { countPendingChanges } from "./mutations";
import { purgeDevice } from "./purge";
import {
  resolveConflict,
  type ResolutionChoice,
  type ResolveOptions,
} from "./resolve";
import {
  filterDishes,
  readSnapshot,
  selectCategories,
  selectDish,
  selectDishes,
  selectLastMealDates,
  selectMealUses,
  selectMeals,
  selectNoteUses,
  selectShoppingList,
  selectDefaultStoreId,
  selectPlanLength,
  selectRegularItems,
  selectRememberedItems,
  selectStores,
  selectStoreUses,
  selectUpcomingMeals,
  type CategoryView,
  type DayMeals,
  type DishFilter,
  type DishList,
  type DishView,
  type MealUse,
  type NoteUse,
  type RegularItemView,
  type ShoppingListView,
  type Shown,
  type Snapshot,
  type StoreUses,
  type UpcomingMeal,
} from "./queries";
import { sharedReadsOf, WAITING, type SharedQuery } from "./shared-reads";
import { createLocalStore, type LocalStore } from "./store";

const LocalDbContext = createContext<LocalDb | null>(null);

/**
 * Replaces the local database for the components below. The application does
 * not need it; tests use it to give each test a database of its own.
 */
export function LocalDbProvider({
  db,
  children,
}: {
  db: LocalDb;
  children: ReactNode;
}) {
  return <LocalDbContext value={db}>{children}</LocalDbContext>;
}

function useLocalDb(): LocalDb {
  return useContext(LocalDbContext) ?? getLocalDb();
}

/** The functions that write to the local database (see ./store). */
export function useLocalStore(): LocalStore {
  const db = useLocalDb();
  return useMemo(() => createLocalStore(db), [db]);
}

/**
 * Runs a query and runs it again whenever the rows it read change.
 * `query` must keep its identity between renders (`useCallback`): a new
 * function is a new query, whose result is `undefined` until it answers.
 */
function useLiveQuery<Result>(
  query: () => Promise<Result>,
): Result | undefined {
  const [state, setState] = useState<
    | { query: unknown; value: Result; failed: false }
    | { query: unknown; error: unknown; failed: true }
  >();

  useEffect(() => {
    const subscription = liveQuery(query).subscribe({
      next: (value) => setState({ query, value, failed: false }),
      error: (error: unknown) => setState({ query, error, failed: true }),
    });
    return () => subscription.unsubscribe();
  }, [query]);

  if (state === undefined || state.query !== query) return undefined;
  // A local database that cannot be read is not something a screen can work
  // around: let the nearest error boundary show it.
  if (state.failed) throw state.error;
  return state.value;
}

/**
 * A read shared by every component that asks for it, and kept in memory: a
 * component that shows up later has the value from its first render.
 */
function useSharedQuery<Result>(
  query: SharedQuery<Result>,
): Result | undefined {
  const reads = sharedReadsOf(useLocalDb());
  const subscribe = useCallback(
    (listener: () => void) => reads.subscribe(query, listener),
    [reads, query],
  );
  const state = useSyncExternalStore(
    subscribe,
    () => reads.peek(query),
    () => WAITING,
  );
  if (state.status === "failed") throw state.error;
  return state.status === "read" ? state.value : undefined;
}

/**
 * A shared read of the household's data: `undefined` on a locked device. The
 * lock is read in the same transaction, so that the read runs again, and
 * gives nothing, as soon as the device locks.
 */
function householdQuery<Result>(
  key: string,
  run: (db: LocalDb) => Promise<Result>,
): SharedQuery<Result | undefined> {
  return {
    key,
    household: true,
    run: (db) =>
      db.transaction("r", db.tables, async () =>
        (await readDeviceLock(db)) === "open" ? run(db) : undefined,
      ),
  };
}

const SNAPSHOT = householdQuery("snapshot", readSnapshot);
const UNREADABLE_ROWS = householdQuery("unreadableRows", readUnreadableRows);
const MEMBER_NAMES = householdQuery("memberNames", readMemberNames);
const DEVICE_SETTINGS = householdQuery("deviceSettings", readDeviceSettings);

/** What the sign-in page needs too: read on a locked device as well. */
const deviceQuery = <Result,>(
  key: string,
  run: (db: LocalDb) => Promise<Result>,
): SharedQuery<Result> => ({ key, run, household: false });

const PENDING_CHANGES = deviceQuery("pendingChanges", countPendingChanges);
const ACCOUNT = deviceQuery("account", readAccount);
const DEVICE_ID = deviceQuery("deviceId", peekDeviceId);
const DEVICE_LOCK = deviceQuery("deviceLock", readDeviceLock);

/**
 * Keeps in memory what the screens have read, for as long as the component
 * shows. In the root layout: the sign-in page is outside the shell, and
 * coming back from it must not read everything again. The settings of the
 * device are read at once: the first screen that needs them is not always
 * the one the application opens on.
 */
export function useKeepSharedReads(): void {
  const reads = sharedReadsOf(useLocalDb());
  useEffect(() => {
    const release = reads.keep();
    reads.preload(DEVICE_SETTINGS);
    return release;
  }, [reads]);
}

/**
 * What `select` takes from the rows of the household. `select` must keep its
 * identity between renders (`useCallback`), or it runs at each of them.
 */
function useSnapshotQuery<Result>(
  select: (snapshot: Snapshot) => Result,
): Result | undefined {
  const snapshot = useSharedQuery(SNAPSHOT);
  return useMemo(
    () => (snapshot === undefined ? undefined : select(snapshot)),
    [snapshot, select],
  );
}

/**
 * The categories in display order (the initial four first, then by label),
 * each with its number of dishes.
 */
export function useCategories(): CategoryView[] | undefined {
  return useSnapshotQuery(selectCategories);
}

/** The stores, in display order. */
export function useStores(): Shown<Store>[] | undefined {
  return useSnapshotQuery(selectStores);
}

/**
 * The regular items, in the order of the household (ticket #164), each with
 * its versions still to be sorted.
 */
export function useRegularItems(): RegularItemView[] | undefined {
  return useSnapshotQuery(selectRegularItems);
}

/** The default store of the household. See `selectDefaultStoreId`. */
export function useDefaultStoreId(): string | null | undefined {
  return useSnapshotQuery(selectDefaultStoreId);
}

/** How many days the planned period lasts. See `selectPlanLength`. */
export function usePlanLength(): PlanLength | undefined {
  return useSnapshotQuery(selectPlanLength);
}

/** The ingredients of the dishes counted by store. See `StoreUses`. */
export function useStoreUses(): StoreUses | undefined {
  return useSnapshotQuery(selectStoreUses);
}

/**
 * The dishes with their categories and ingredients, sorted by name.
 * `filter` narrows the list without reading the database again.
 */
export function useDishes(filter: DishFilter = {}): DishList | undefined {
  const all = useSnapshotQuery(selectDishes);
  const { search, categoryIds, course } = filter;
  return useMemo(
    () =>
      all && {
        dishes: filterDishes(all, { search, categoryIds, course }),
        total: all.length,
      },
    [all, search, categoryIds, course],
  );
}

/**
 * One dish; `null` when it does not exist or has been deleted. Read from the
 * database when it is asked for, not from what the screens share: a form
 * keeps the dish it opens with, and what is shared can be older, for an
 * instant, than the change just saved.
 */
export function useDish(
  id: string | null | undefined,
): DishView | null | undefined {
  const db = useLocalDb();
  const query = useCallback(
    async () => (id ? selectDish(await readSnapshot(db), id) : null),
    [db, id],
  );
  return useLiveQuery(query);
}

/**
 * The meals of the `length` days starting at `from`, one entry per day;
 * without `length`, those of the planned period of the household.
 */
export function useMeals(
  from: CivilDate,
  length?: number,
): DayMeals[] | undefined {
  const select = useCallback(
    (snapshot: Snapshot) => selectMeals(snapshot, from, length),
    [from, length],
  );
  return useSnapshotQuery(select);
}

/**
 * The meals from `today` on where a dish is planned, in time order: exactly
 * the ones `dishes.remove` takes it out of.
 */
export function useUpcomingMeals(
  dishId: string,
  today: CivilDate,
): UpcomingMeal[] | undefined {
  const select = useCallback(
    (snapshot: Snapshot) => selectUpcomingMeals(snapshot, dishId, today),
    [dishId, today],
  );
  return useSnapshotQuery(select);
}

/**
 * The meals from `today` on where at least one of the dishes is planned, in
 * time order: the ones `dishes.removeMany` takes them out of. `dishIds`
 * should keep its identity between renders (`useMemo`): a new array goes
 * through the snapshot again.
 */
export function useUpcomingMealsOf(
  dishIds: readonly string[],
  today: CivilDate,
): UpcomingMeal[] | undefined {
  const select = useCallback(
    (snapshot: Snapshot) => selectUpcomingMeals(snapshot, dishIds, today),
    [dishIds, today],
  );
  return useSnapshotQuery(select);
}

/**
 * The last day before `today` each dish was in a meal, by dish, however long
 * ago.
 */
export function useLastMealDates(
  today: CivilDate,
): Map<string, CivilDate> | undefined {
  const select = useCallback(
    (snapshot: Snapshot) => selectLastMealDates(snapshot, today),
    [today],
  );
  return useSnapshotQuery(select);
}

/**
 * The use of each dish in the meals, past and planned, by dish (`MealUse`).
 * A dish in no meal is absent. Nothing is computed while `today` is `null`.
 */
export function useMealUses(
  today: CivilDate | null,
): Map<string, MealUse> | undefined {
  const select = useCallback(
    (snapshot: Snapshot) =>
      today === null ? undefined : selectMealUses(snapshot, today),
    [today],
  );
  return useSnapshotQuery(select);
}

/**
 * The free texts already written in a meal, one per text, the most recently
 * used first, with their last and next day.
 */
export function useNoteUses(today: CivilDate): NoteUse[] | undefined {
  const select = useCallback(
    (snapshot: Snapshot) => selectNoteUses(snapshot, today),
    [today],
  );
  return useSnapshotQuery(select);
}

/**
 * The shopping list of the `length` days starting at `from`, by store;
 * without `length`, that of the planned period of the household.
 */
export function useShoppingList(
  from: CivilDate,
  length?: number,
): ShoppingListView | undefined {
  const select = useCallback(
    (snapshot: Snapshot) => selectShoppingList(snapshot, from, length),
    [from, length],
  );
  return useSnapshotQuery(select);
}

/**
 * The articles ever typed by hand, to suggest while a new one is typed
 * (ticket #139). `undefined` until the database has answered.
 */
export function useRememberedItems(): RememberedItem[] | undefined {
  return useSnapshotQuery(selectRememberedItems);
}

/**
 * Number of changes made on this device that the server does not have yet:
 * one per gesture. `undefined` until the database has answered.
 */
export function usePendingChangeCount(): number | undefined {
  return useSharedQuery(PENDING_CHANGES);
}

/**
 * Number of rows this version of the application could not read (ticket
 * #219). `undefined` until the database has answered.
 */
export function useUnreadableRowCount(): number | undefined {
  return useSharedQuery(UNREADABLE_ROWS)?.length;
}

/**
 * The keys of the conflicts left to sort (`conflictKey`). Taken from the same
 * read as the cards (`useConflictBoard`), so that both change together: read
 * apart, the keys came first, and the card of a conflict just sorted showed
 * again until the rows followed (ticket #249).
 */
export function useConflictKeys(): string[] | undefined {
  return useSnapshotQuery(selectConflictKeys);
}

export function useConflictCount(): number | undefined {
  const db = useLocalDb();
  const query = useCallback(() => countConflicts(db), [db]);
  return useLiveQuery(query);
}

/**
 * Names of the people who sync, by account (`conflictBy` of a row): "Conflit
 * · Camille". Empty until the first pull; `undefined` until the database has
 * answered.
 */
export function useMemberNames(): Record<string, string> | undefined {
  return useSharedQuery(MEMBER_NAMES);
}

/**
 * Who signed in on this device: `null` before the first sign-in, `undefined`
 * until the database has answered. See `Account`.
 */
export function useAccount(): Account | null | undefined {
  return useSharedQuery(ACCOUNT);
}

/**
 * The identifier of this device, `null` until it has one (the first sync
 * gives it), `undefined` until the database has answered. Read only: it names
 * the device in Sentry, see `peekDeviceId`.
 */
export function useDeviceId(): string | null | undefined {
  return useSharedQuery(DEVICE_ID);
}

/**
 * A setting of this device only, never synced: `null` until set, `undefined`
 * until the database has answered. See `readDeviceSettings`.
 */
export function useDeviceSetting(
  key: string,
): [string | null | undefined, (value: string | null) => Promise<void>] {
  const db = useLocalDb();
  const settings = useSharedQuery(DEVICE_SETTINGS);
  const value = settings && (settings.get(key) ?? null);
  const setValue = useCallback(
    (next: string | null) => storeDeviceSetting(db, key, next),
    [db, key],
  );
  return [value, setValue];
}

/**
 * The regular items ticked today on this device (see `readRegularChecks`),
 * and how to tick one; `undefined` until the database has answered.
 */
export function useRegularChecks(
  day: CivilDate,
): [
  ReadonlySet<string> | undefined,
  (id: string, checked: boolean) => Promise<void>,
] {
  const db = useLocalDb();
  const query = useCallback(
    async () => new Set(await readRegularChecks(db, day)),
    [db, day],
  );
  const checks = useLiveQuery(query);
  const check = useCallback(
    (id: string, checked: boolean) => storeRegularCheck(db, day, id, checked),
    [db, day],
  );
  return [checks, check];
}

/**
 * Whether the application opens on this device, live (see
 * `readDeviceLock`): `undefined` until the database has answered.
 */
export function useDeviceLock(): DeviceLock | undefined {
  return useSharedQuery(DEVICE_LOCK);
}

/** Reads now (not live) whether the application opens on this device. */
export function useReadDeviceLock(): () => Promise<DeviceLock> {
  const db = useLocalDb();
  return useCallback(() => readDeviceLock(db), [db]);
}

/**
 * Calls `onOpened` when the device opens while the component shows: it was
 * read locked, then open (a sign-in in another tab). Only what the database
 * says since the component shows counts, never a value of `useDeviceLock`:
 * Next.js keeps a page it left, hidden, with what it last read, and that
 * value may be older than the sign-in that left the page (ticket #234).
 */
export function useOnDeviceOpened(onOpened: () => void): void {
  const db = useLocalDb();
  const opened = useEffectEvent(onOpened);
  useEffect(() => {
    let before: DeviceLock | undefined;
    const subscription = liveQuery(() => readDeviceLock(db)).subscribe({
      next: (lock) => {
        const wasLocked = before !== undefined && before !== "open";
        before = lock;
        if (wasLocked && lock === "open") opened();
      },
      // A database that cannot be read is reported by the reads of the page.
      error: () => {},
    });
    return () => subscription.unsubscribe();
  }, [db]);
}

/**
 * Whether the device was signed out (and emptied) since the last sign-in:
 * `null` if not, `undefined` until the database has answered.
 */
export function useSignedOut(): SignedOut | null | undefined {
  const db = useLocalDb();
  const query = useCallback(() => readSignedOut(db), [db]);
  return useLiveQuery(query);
}

/** What the sign-in screen records on this device. */
export function useAccountRecorder(): {
  signedIn: (account: Omit<Account, "signedIn">) => Promise<void>;
  /** The account of the device, read now (not live). */
  readAccount: () => Promise<Account | null>;
  /** Changes still waiting to leave, read now (not live). */
  countPendingChanges: () => Promise<number>;
  /** Empties the device (see ./purge). */
  purge: (options: { revocationPending: boolean }) => Promise<void>;
  /** The server confirmed that the session is revoked. */
  sessionRevoked: () => Promise<void>;
} {
  const db = useLocalDb();
  return useMemo(
    () => ({
      signedIn: (account) => storeAccount(db, { ...account, signedIn: true }),
      readAccount: () => readAccount(db),
      countPendingChanges: () => countPendingChanges(db),
      purge: (options) => purgeDevice(db, options),
      sessionRevoked: () => markSessionRevoked(db),
    }),
    [db],
  );
}

/** What describes a conflict: every row of the device. */
export type ConflictSnapshot = Snapshot;

/**
 * The conflicts left to sort, most recent first, read in one go with the
 * rows that describe them (names of dishes, stores, meals…).
 */
export function useConflictBoard():
  { conflicts: Conflict[]; snapshot: ConflictSnapshot } | undefined {
  const names = useMemberNames();
  const select = useCallback(
    (snapshot: Snapshot) => ({
      conflicts: selectConflicts(snapshot, names ?? {}),
      snapshot,
    }),
    [names],
  );
  const board = useSnapshotQuery(select);
  // Wait for the names: who made the change is in the wording of a card.
  return names === undefined ? undefined : board;
}

/** Sorts a conflict out with an ordinary write (see ./resolve). */
export function useConflictResolver(): (
  conflict: { table: TableName; rowId: string },
  choice: ResolutionChoice,
  options: ResolveOptions,
) => Promise<boolean> {
  const db = useLocalDb();
  return useCallback(
    (conflict, choice, options) =>
      resolveConflict(db, conflict, choice, options),
    [db],
  );
}

/** The conflicts left to sort, most recent first (see ./conflicts). */
export function useConflicts(): Conflict[] | undefined {
  const db = useLocalDb();
  const query = useCallback(() => listConflicts(db), [db]);
  return useLiveQuery(query);
}

// What the screens need besides the hooks: they import nothing else from the
// local database.
/**
 * The `weekCount` most recent weeks with a meal before `today`, the most
 * recent first: the history. Asking for more weeks shows older ones.
 */
export function useHistory(
  today: CivilDate,
  weekCount: number,
): History | undefined {
  const select = useCallback(
    (snapshot: Snapshot) => selectHistory(snapshot, today, weekCount),
    [today, weekCount],
  );
  return useSnapshotQuery(select);
}

export { countPlannedMeals, NO_MEAL_USE } from "./queries";
export type { History, HistoryWeek } from "./history";
export type { BulkChange, BulkResult } from "./bulk";
export type { DishMerge } from "./merge";
export type {
  CategoryView,
  DayMeals,
  DishFilter,
  DishList,
  DishView,
  IngredientView,
  MealEntry,
  MealItem,
  MealNoteEntry,
  MealRemarkEntry,
  MealUse,
  NoteUse,
  RegularItemView,
  ShoppingLineView,
  ShoppingListView,
  ShoppingSection,
  Shown,
  StoreUses,
  UpcomingMeal,
} from "./queries";
export type {
  CategoryChanges,
  CategoryInput,
  DishIngredientInput,
  DishInput,
  LocalStore,
  MealRef,
  ShoppingLineRef,
} from "./store";
export type { Account, DeviceLock, SignedOut } from "./meta";
export type { Conflict } from "./conflicts";
export { conflictKey } from "./conflicts";
export { resolutionChoices } from "./resolve";
export type { ResolutionChoice } from "./resolve";
export type { ShoppingLine } from "@/lib/model/shopping-list";
export type {
  Category,
  CategoryColor,
  CategoryIcon,
  ConflictKind,
  MealNote,
  MealRemark,
  Store,
} from "@/lib/model/schema";
export { CATEGORY_COLORS, CATEGORY_ICONS } from "@/lib/model/schema";
