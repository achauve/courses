import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { applyPullResponse } from "@/lib/sync/apply";
import { buildDemoData } from "@/lib/model/demo-data";
import { newId } from "@/lib/model/ids";

import { createLocalDb, type LocalDb } from "./db";
import {
  LocalDbProvider,
  conflictKey,
  useAccount,
  useConflictBoard,
  useConflictKeys,
  useDeviceLock,
  useDeviceSetting,
  useDishes,
  useHistory,
  useKeepSharedReads,
  useMeals,
  useMemberNames,
  useShoppingList,
  useStores,
} from "./hooks";
import {
  markSessionRefused,
  readSignedInAt,
  storeAccount,
  storeDeviceSetting,
  storeMembers,
} from "./meta";
import { listPendingMutations } from "./mutations";
import { purgeDevice, purgeDisconnectedDevice } from "./purge";
import { seedLocalDb } from "./seed";
import {
  sharedReadsOf,
  type SharedQuery,
  type SharedState,
} from "./shared-reads";
import { createLocalStore } from "./store";
import { createTestDb, TEST_ACCOUNT } from "./testing";

const START = "2026-12-21";
let db: LocalDb;

beforeEach(async () => {
  db = createTestDb();
  await seedLocalDb(db, buildDemoData(START));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await db.delete();
});

const wrapper = ({ children }: { children: ReactNode }) => (
  <LocalDbProvider db={db}>{children}</LocalDbProvider>
);
const render = <Result,>(hook: () => Result) => renderHook(hook, { wrapper });

/** What the memory holds under a key, without starting any read. */
const kept = (key: string): SharedState<unknown> =>
  sharedReadsOf(db).peek({ key } as SharedQuery<unknown>);

/** The root layout, then a first screen that read the database. */
async function openFirstScreen() {
  render(() => useKeepSharedReads());
  const screen = render(() => ({
    stores: useStores(),
    names: useMemberNames(),
    setting: useDeviceSetting("test")[0],
  }));
  await waitFor(() => {
    expect(screen.result.current.stores).toBeDefined();
    expect(screen.result.current.names).toBeDefined();
    expect(screen.result.current.setting).toBeDefined();
  });
  return screen;
}

/** The keys that hold data of the household: none on a locked device. */
const HOUSEHOLD_KEYS = ["snapshot", "memberNames", "deviceSettings"];

describe("a screen opened after another", () => {
  it("has its values from its first render", async () => {
    const first = await openFirstScreen();
    first.unmount();

    const renders: unknown[] = [];
    render(() => {
      const values = [
        useMeals(START),
        useDishes(),
        useShoppingList(START),
        useHistory(START, 4),
      ];
      renders.push(values);
      return values;
    });
    expect(renders[0]).not.toContain(undefined);
  });

  it("reads the tables once for all the hooks", async () => {
    const read = vi.spyOn(db.mealDishes, "toArray");
    const tables = vi.spyOn(db, "table");
    const { result } = render(() => [
      useMeals(START),
      useDishes(),
      useShoppingList(START),
      useStores(),
    ]);
    await waitFor(() => expect(result.current).not.toContain(undefined));
    expect(read.mock.calls.length).toBeLessThanOrEqual(1);
    expect(
      tables.mock.calls.filter(([name]) => name === "mealDishes"),
    ).toHaveLength(1);
  });

  it("has the account at once", async () => {
    render(() => useKeepSharedReads());
    const first = render(() => useAccount());
    await waitFor(() => expect(first.result.current).toEqual(TEST_ACCOUNT));
    first.unmount();
    await act(async () => {});

    expect(render(() => useAccount()).result.current).toEqual(TEST_ACCOUNT);
  });
});

describe("the memory follows the database", () => {
  it("while no screen listens, for a write of this tab", async () => {
    const first = await openFirstScreen();
    first.unmount();

    await createLocalStore(db).stores.create({ label: "Épicerie" });

    await waitFor(() =>
      expect(JSON.stringify(kept("snapshot"))).toContain("Épicerie"),
    );
  });

  it("for a write made through another connection", async () => {
    const { result } = await openFirstScreen();
    const other = createLocalDb(db.name);
    await act(() =>
      createLocalStore(other).stores.create({ label: "Épicerie" }),
    );

    await waitFor(() =>
      expect(result.current.stores?.map((row) => row.label)).toContain(
        "Épicerie",
      ),
    );
    other.close();
  });

  it("for the answer to a sync, which queues no mutation", async () => {
    const { result } = await openFirstScreen();
    const [store] = await db.stores.toArray();
    await act(() =>
      applyPullResponse(db, {
        rows: { stores: [{ ...store!, label: "Halles", serverVersion: 9 }] },
        cursor: 9,
        hasMore: false,
      }),
    );

    await waitFor(() =>
      expect(result.current.stores?.map((row) => row.label)).toContain(
        "Halles",
      ),
    );
    expect(await listPendingMutations(db)).toEqual([]);
  });

  it("and is dropped once nothing follows the database any more", async () => {
    const { unmount } = render(() => useStores());
    await waitFor(() => expect(kept("snapshot").status).toBe("read"));
    unmount();
    await act(async () => {});
    expect(kept("snapshot").status).toBe("waiting");
  });
});

describe("a device that locks", () => {
  beforeEach(async () => {
    await storeMembers(db, [{ id: "member", displayName: "Camille" }]);
    await storeDeviceSetting(db, "test", "1");
  });

  const expectNothingKept = () => {
    for (const key of HOUSEHOLD_KEYS) {
      const state = kept(key);
      expect(state.status === "read" ? state.value : undefined, key).toBe(
        undefined,
      );
    }
  };

  const locks: [string, () => Promise<unknown>][] = [
    ["signed out here", () => purgeDevice(db, { revocationPending: false })],
    [
      "disconnected from another device",
      async () => purgeDisconnectedDevice(db, await readSignedInAt(db)),
    ],
    [
      "whose session is refused",
      async () => markSessionRefused(db, await readSignedInAt(db)),
    ],
  ];

  it.each(locks)("%s keeps nothing, at once and after", async (_, lock) => {
    await openFirstScreen();
    expect(kept("snapshot").status).toBe("read");

    await act(async () => {
      await lock();
      // Not after a while: as soon as the lock is written.
      expectNothingKept();
    });

    // Read again since, by a device that is locked.
    await waitFor(() => expect(kept("snapshot").status).toBe("read"));
    expectNothingKept();
    const next = render(() => [useStores(), useDishes(), useMemberNames()]);
    await act(async () => {});
    expect(next.result.current).toEqual([undefined, undefined, undefined]);
  });

  it.each([
    [
      "signed out",
      (other: LocalDb) => purgeDevice(other, { revocationPending: false }),
    ],
    [
      "refused",
      async (other: LocalDb) =>
        markSessionRefused(other, await readSignedInAt(other)),
    ],
  ] as const)("%s in another tab keeps nothing here", async (_, lock) => {
    const { result } = await openFirstScreen();
    const device = render(() => useDeviceLock());
    const other = createLocalDb(db.name);

    await act(async () => {
      await lock(other);
    });

    await waitFor(() => expect(result.current.stores).toBeUndefined());
    await waitFor(() => expect(device.result.current).not.toBe("open"));
    await waitFor(expectNothingKept);
    other.close();
  });

  it("gives the data again once signed in again", async () => {
    const { result } = await openFirstScreen();
    await act(async () => {
      await markSessionRefused(db, await readSignedInAt(db));
    });
    await waitFor(() => expect(kept("snapshot").status).toBe("read"));
    expect(result.current.stores).toBeUndefined();

    await act(() => storeAccount(db, TEST_ACCOUNT));
    await waitFor(() => expect(result.current.stores).toHaveLength(3));
  });

  it("does not take back an answer read before the lock", async () => {
    render(() => useKeepSharedReads());
    let answer: (value: string) => void = () => {};
    let runs = 0;
    const query: SharedQuery<string | undefined> = {
      key: "slow",
      household: true,
      run: () => {
        runs += 1;
        return runs === 1
          ? new Promise((resolve) => (answer = resolve))
          : Promise.resolve(undefined);
      },
    };
    const release = sharedReadsOf(db).subscribe(query, () => {});
    await waitFor(() => expect(runs).toBe(1));

    await purgeDevice(db, { revocationPending: false });
    await waitFor(() => expect(kept("slow").status).toBe("read"));
    answer("a dish of the household");
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(kept("slow")).toEqual({ status: "read", value: undefined });
    release();
  });
});

it("gives the conflicts and their keys together, never one before the other (ticket #249)", async () => {
  const dish = (await db.dishes.toCollection().first())!;
  const copy = {
    ...dish,
    id: newId(),
    name: "Autre nom",
    conflictOf: dish.id,
    conflictKind: "edit" as const,
    conflictBy: newId(),
    conflictAt: "2026-12-18T18:42:00.000Z",
  };
  await db.dishes.add(copy);
  // Every state a screen could show.
  const shown: { keys: string[]; board: string[] }[] = [];
  const { result } = render(() => {
    const keys = useConflictKeys();
    const board = useConflictBoard()?.conflicts.map(({ table, row }) =>
      conflictKey(table, row.id),
    );
    if (keys !== undefined && board !== undefined) shown.push({ keys, board });
    return { keys, board };
  });
  await waitFor(() =>
    expect(result.current.board).toEqual([conflictKey("dishes", copy.id)]),
  );

  await act(() =>
    db.dishes.update(copy.id, { deletedAt: "2026-12-19T10:00:00.000Z" }),
  );
  await waitFor(() => {
    expect(result.current.keys).toEqual([]);
    expect(result.current.board).toEqual([]);
  });

  for (const { keys, board } of shown) expect(keys).toEqual(board);
});

it("tries a read that failed again for the next component", async () => {
  render(() => useKeepSharedReads());
  let runs = 0;
  const query: SharedQuery<string> = {
    key: "broken",
    household: false,
    run: () => {
      runs += 1;
      return runs === 1
        ? Promise.reject(new Error("unreadable"))
        : Promise.resolve("read");
    },
  };
  const reads = sharedReadsOf(db);
  const release = reads.subscribe(query, () => {});
  await waitFor(() => expect(kept("broken").status).toBe("failed"));
  release();
  expect(kept("broken").status).toBe("waiting");

  reads.subscribe(query, () => {});
  await waitFor(() =>
    expect(kept("broken")).toEqual({ status: "read", value: "read" }),
  );
});
