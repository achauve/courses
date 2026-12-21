import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildDemoData } from "@/lib/model/demo-data";

import type { LocalDb } from "./db";
import {
  LocalDbProvider,
  useCategories,
  useDish,
  useDishes,
  useLocalStore,
  useMeals,
  usePendingChangeCount,
  useShoppingList,
  useStores,
} from "./hooks";
import { acknowledgeMutations, listPendingMutations } from "./mutations";
import { seedLocalDb } from "./seed";
import { createLocalStore, type LocalStore } from "./store";
import { createTestDb } from "./testing";

const START = "2026-12-21";
let db: LocalDb;
let store: LocalStore;

beforeEach(async () => {
  db = createTestDb();
  store = createLocalStore(db);
  await seedLocalDb(db, buildDemoData(START));
});

afterEach(async () => {
  await db.delete();
});

const wrapper = ({ children }: { children: ReactNode }) => (
  <LocalDbProvider db={db}>{children}</LocalDbProvider>
);

/** Renders a hook on the test database and waits for its first result. */
async function renderLive<Result>(hook: () => Result) {
  const rendered = renderHook(hook, { wrapper });
  await waitFor(() => expect(rendered.result.current).toBeDefined());
  return rendered as { result: { current: NonNullable<Result> } };
}

describe("live reads", () => {
  it("returns undefined, then the rows", async () => {
    const { result } = renderHook(() => useStores(), { wrapper });
    expect(result.current).toBeUndefined();
    await waitFor(() =>
      expect(result.current?.map((row) => row.label)).toEqual([
        "Supermarché",
        "Marché",
        "Boulangerie",
      ]),
    );
  });

  it("follows a write made through the store", async () => {
    const { result } = await renderLive(() => useCategories());
    expect(result.current).toHaveLength(4);

    await act(() => store.categories.create({ label: "Végétarien" }));

    await waitFor(() =>
      expect(result.current.map((category) => category.label)).toContain(
        "Végétarien",
      ),
    );
  });

  it("follows the dishes and narrows them without reading again", async () => {
    const { result, rerender } = renderHook(
      (filter: { search?: string }) => useDishes(filter),
      { wrapper, initialProps: {} },
    );
    await waitFor(() => expect(result.current?.total).toBe(11));

    rerender({ search: "gratin" });
    // The filter applies at once: no loading state between two searches.
    expect(result.current).toMatchObject({
      total: 11,
      dishes: [{ name: "Gratin dauphinois" }],
    });

    await act(() =>
      store.dishes.save({
        name: "Gratin de courgettes",
        categoryIds: [],
        ingredients: [{ label: "Courgettes", defaultStoreId: null }],
      }),
    );
    await waitFor(() =>
      expect(result.current).toMatchObject({
        total: 12,
        dishes: [
          { name: "Gratin dauphinois" },
          { name: "Gratin de courgettes", pending: true },
        ],
      }),
    );
  });

  it("follows one dish, and says when it is gone", async () => {
    const id = await store.dishes.save({
      name: "Dahl",
      categoryIds: [],
      ingredients: [{ label: "Lentilles corail", defaultStoreId: null }],
    });
    const { result } = await renderLive(() => useDish(id));
    expect(result.current).toMatchObject({
      name: "Dahl",
      ingredients: [{ label: "Lentilles corail" }],
    });

    await act(() => store.dishes.remove(id));

    await waitFor(() => expect(result.current).toBeNull());
  });

  it("follows the meals of the week", async () => {
    const { result } = await renderLive(() => useMeals(START));
    const friday = () => result.current[4];
    expect(friday().dinner).toEqual([]);

    const dishes = await db.dishes.toArray();
    await act(() =>
      store.meals.addDishes({ date: friday().date, slot: "dinner" }, [
        dishes[0].id,
      ]),
    );
    await waitFor(() =>
      expect(friday().dinner.map((entry) => entry.dish.id)).toEqual([
        dishes[0].id,
      ]),
    );

    await act(() =>
      store.meals.removeDish(
        { date: friday().date, slot: "dinner" },
        dishes[0].id,
      ),
    );
    await waitFor(() => expect(friday().dinner).toEqual([]));
  });

  it("follows the shopping list when a line is checked", async () => {
    const { result } = await renderLive(() => useShoppingList(START));
    const remaining = result.current.remainingCount;
    const line = result.current.lines.find((candidate) => !candidate.checked)!;

    await act(() => store.shopping.setChecked(line, true));

    await waitFor(() =>
      expect(result.current.remainingCount).toBe(remaining - 1),
    );
  });

  it("reads again when the window changes", async () => {
    const { result, rerender } = renderHook(
      (from: string) => useMeals(from, 1),
      { wrapper, initialProps: START },
    );
    await waitFor(() => expect(result.current?.[0].date).toBe(START));

    rerender("2026-12-22");
    // Never the meals of another day while the new ones load.
    expect(result.current).toBeUndefined();
    await waitFor(() => expect(result.current?.[0].date).toBe("2026-12-22"));
  });
});

describe("writes from a screen", () => {
  it("gives the store of the database in use", async () => {
    const { result } = renderHook(
      () => ({ store: useLocalStore(), stores: useStores() }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.stores).toHaveLength(3));

    await act(() => result.current.store.stores.create({ label: "Épicerie" }));

    await waitFor(() => expect(result.current.stores).toHaveLength(4));
    expect(await db.stores.count()).toBe(4);
  });
});

describe("pending changes", () => {
  it("counts the gestures waiting to be sent, and follows the queue", async () => {
    const { result } = renderHook(() => usePendingChangeCount(), { wrapper });
    await waitFor(() => expect(result.current).toBe(0));

    await act(async () => {
      await store.categories.create({ label: "Végétarien" });
      await store.dishes.save({
        name: "Dahl",
        categoryIds: [],
        ingredients: [{ label: "Lentilles corail", defaultStoreId: null }],
      });
    });
    await waitFor(() => expect(result.current).toBe(2));

    const queued = await listPendingMutations(db);
    await act(() =>
      acknowledgeMutations(
        db,
        queued.map((mutation) => mutation.id),
      ),
    );
    await waitFor(() => expect(result.current).toBe(0));
  });
});
