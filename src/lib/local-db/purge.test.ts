import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  OFFLINE_QUEUE_DB,
  OFFLINE_QUEUE_STORE,
  attachMonitor,
  identifyMonitoring,
  type Monitor,
} from "@/lib/monitoring/identity";
import { applyPullResponse, applyPushResponse } from "@/lib/sync/apply";
import { INITIAL_CATEGORIES } from "@/lib/model/initial-data";
import { newRowDefaults } from "@/lib/model/schema";
import { TABLE_NAMES } from "@/lib/model/tables";

import { createLocalDb, type LocalDb } from "./db";
import {
  advanceCursor,
  DeviceLockedError,
  markSessionRefused,
  readSignedInAt,
  markSessionRevoked,
  readAccount,
  readCursor,
  readDeviceId,
  readSignedOut,
  storeAccount,
  storeMembers,
} from "./meta";
import { listPendingMutations } from "./mutations";
import { purgeDevice, purgeDisconnectedDevice } from "./purge";
import { createLocalStore } from "./store";
import { createTestDb } from "./testing";

const NOW = "2026-12-20T10:00:00.000Z";
const CAMILLE = {
  email: "camille@example.test",
  displayName: "Camille",
  signedIn: true,
};

let db: LocalDb;
/** The same database, opened by another tab or the installed application. */
let otherTab: LocalDb;

beforeEach(async () => {
  db = createTestDb();
  otherTab = createLocalDb(db.name);
  await storeAccount(db, CAMILLE);
});

afterEach(async () => {
  otherTab.close();
  await db.delete();
});

/** A device in use: rows, a queue, a cursor, an identifier, members. */
async function useDevice() {
  const store = createLocalStore(db, { now: () => new Date(NOW) });
  await store.stores.create({ label: "Marché" });
  await store.categories.create({ label: "Soupes" });
  await advanceCursor(db, 42);
  await readDeviceId(db);
  await storeMembers(db, [{ id: "m1", displayName: "Camille" }]);
}

async function countRows(target: LocalDb) {
  const counts = await Promise.all(
    TABLE_NAMES.map(async (table) => [
      table,
      await target.table(table).count(),
    ]),
  );
  return Object.fromEntries(counts) as Record<string, number>;
}

describe("purgeDevice", () => {
  it("empties every table, the queue and the sync state, and keeps only the starting categories", async () => {
    await useDevice();
    const deviceId = await readDeviceId(db);

    await purgeDevice(db, { revocationPending: true });

    expect(await countRows(db)).toEqual({
      ...Object.fromEntries(TABLE_NAMES.map((table) => [table, 0])),
      categories: INITIAL_CATEGORIES.length,
    });
    // Rapide and Froid only: Normal and Long left the starting set.
    expect(
      (await db.categories.toArray()).map((row) => row.label).sort(),
    ).toEqual(["Froid", "Rapide"]);
    expect(await listPendingMutations(db)).toEqual([]);
    expect(await readCursor(db)).toBe(0);
    expect(await readAccount(db)).toBeNull();
    // Only the mark is left in the meta store: no identifier, no members.
    expect(await db.meta.toArray()).toEqual([
      { key: "signedOut", value: { revocationPending: true } },
    ]);
    expect(deviceId).not.toBeUndefined();
  });

  it("records that the server revoked the session", async () => {
    await purgeDevice(db, { revocationPending: true });
    await markSessionRevoked(db);
    expect(await readSignedOut(db)).toEqual({ revocationPending: false });
  });

  it("is ended by the next sign-in, with a new device identifier", async () => {
    await useDevice();
    const before = await readDeviceId(db);
    await purgeDevice(db, { revocationPending: false });

    await storeAccount(db, CAMILLE);

    expect(await readSignedOut(db)).toBeNull();
    expect(await readDeviceId(db)).not.toBe(before);
    // Revoking an old session afterwards does not sign the device out again.
    await markSessionRevoked(db);
    expect(await readSignedOut(db)).toBeNull();
  });
});

describe("after the purge, nothing is written again", () => {
  beforeEach(async () => {
    await useDevice();
    await purgeDevice(db, { revocationPending: false });
  });

  it("refuses a gesture of another tab, and leaves the queue empty", async () => {
    const store = createLocalStore(otherTab, { now: () => new Date(NOW) });

    await expect(store.stores.create({ label: "Primeur" })).rejects.toThrow(
      DeviceLockedError,
    );

    expect(await db.stores.count()).toBe(0);
    expect(await db.mutations.count()).toBe(0);
  });

  it("drops a pull answer that arrives afterwards, in any tab", async () => {
    const answer = {
      rows: {
        stores: [
          {
            ...newRowDefaults(),
            id: "0193a9b8-0000-7000-8000-000000000001",
            label: "Marché",
            position: 0,
            serverVersion: 7,
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
      },
      cursor: 7,
      hasMore: false,
    };

    await expect(applyPullResponse(otherTab, answer)).rejects.toThrow(
      DeviceLockedError,
    );

    expect(await db.stores.count()).toBe(0);
    expect(await readCursor(db)).toBe(0);
  });

  it("drops a push answer that arrives afterwards", async () => {
    await expect(
      applyPushResponse(otherTab, [], { results: [], rows: {}, missing: [] }),
    ).rejects.toThrow(DeviceLockedError);
  });

  it("creates no device identifier", async () => {
    await expect(readDeviceId(otherTab)).rejects.toThrow(DeviceLockedError);
    expect(await db.meta.count()).toBe(1);
  });
});

describe("Sentry's identity and queue (ticket #204)", () => {
  /** Sentry's queue of errors kept offline, with `count` envelopes in it. */
  async function seedSentryQueue(count: number): Promise<IDBDatabase> {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(OFFLINE_QUEUE_DB, 1);
      request.onupgradeneeded = () =>
        request.result.createObjectStore(OFFLINE_QUEUE_STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = database.transaction(OFFLINE_QUEUE_STORE, "readwrite");
    for (let key = 1; key <= count; key += 1) {
      transaction.objectStore(OFFLINE_QUEUE_STORE).put(`envelope ${key}`, key);
    }
    await new Promise((resolve) => {
      transaction.oncomplete = resolve;
    });
    return database;
  }

  function queueSize(database: IDBDatabase): Promise<number> {
    return new Promise((resolve, reject) => {
      const request = database
        .transaction(OFFLINE_QUEUE_STORE, "readonly")
        .objectStore(OFFLINE_QUEUE_STORE)
        .count();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  beforeEach(() => {
    vi.stubEnv(
      "NEXT_PUBLIC_SENTRY_DSN",
      "https://public@o0.ingest.example.test/1",
    );
  });

  /** Sentry's queue cannot be opened; the local database still can. */
  function breakSentryQueue(open: (database: string) => unknown) {
    const realOpen = indexedDB.open.bind(indexedDB);
    vi.spyOn(indexedDB, "open").mockImplementation(((
      name: string,
      version?: number,
    ) =>
      name === OFFLINE_QUEUE_DB
        ? open(name)
        : realOpen(name, version)) as typeof indexedDB.open);
  }

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await new Promise<void>((resolve) => {
      const request = indexedDB.deleteDatabase(OFFLINE_QUEUE_DB);
      request.onsuccess = request.onerror = request.onblocked = () => resolve();
    });
  });

  it("signing out empties the queue of errors kept offline and the identity given to Sentry", async () => {
    const queue = await seedSentryQueue(4);
    const monitor: Monitor = { identify: vi.fn(), forget: vi.fn() };
    attachMonitor(monitor);
    identifyMonitoring({ member: "Camille", device: "3fa9c1d2" });

    await purgeDevice(db, { revocationPending: false });
    await vi.waitFor(async () => expect(await queueSize(queue)).toBe(0));

    expect(monitor.forget).toHaveBeenCalledOnce();
    queue.close();
  });

  it("leaves the local database as it was emptied, whatever Sentry does", async () => {
    breakSentryQueue(() => {
      throw new Error("blocked");
    });
    attachMonitor({
      identify: vi.fn(),
      forget: () => {
        throw new Error("boom");
      },
    });

    await expect(
      purgeDevice(db, { revocationPending: false }),
    ).resolves.toBeUndefined();

    expect(await readAccount(db)).toBeNull();
    expect((await readSignedOut(db))?.revocationPending).toBe(false);
  });

  it("does not wait for Sentry's queue", async () => {
    // A queue that never answers: the purge is done long before the limit.
    breakSentryQueue(() => ({}) as IDBOpenDBRequest);

    await expect(
      purgeDevice(db, { revocationPending: false }),
    ).resolves.toBeUndefined();

    expect(await readAccount(db)).toBeNull();
  });

  it("a refused session empties nothing of Sentry's either", async () => {
    const queue = await seedSentryQueue(2);
    const monitor: Monitor = { identify: vi.fn(), forget: vi.fn() };
    attachMonitor(monitor);

    await markSessionRefused(db, await readSignedInAt(db));

    expect(await queueSize(queue)).toBe(2);
    expect(monitor.forget).not.toHaveBeenCalled();
    queue.close();
  });
});

describe("purgeDisconnectedDevice", () => {
  it("empties the device and counts the gestures lost", async () => {
    await useDevice();

    expect(await purgeDisconnectedDevice(db, await readSignedInAt(db))).toBe(
      true,
    );

    expect(await listPendingMutations(db)).toEqual([]);
    expect(await db.meta.toArray()).toEqual([
      { key: "signedOut", value: { revocationPending: true, lostChanges: 2 } },
    ]);
    // Once the cookie is erased, the page still says what happened.
    await markSessionRevoked(db);
    expect(await readSignedOut(db)).toEqual({
      revocationPending: false,
      lostChanges: 2,
    });
  });

  it("leaves the device whole when it is cut before the end", async () => {
    await useDevice();
    const before = await countRows(db);
    const pending = await listPendingMutations(db);
    // The mark is the last thing written: everything else is done by then.
    const cut = () => {
      throw new Error("cut");
    };
    db.meta.hook("creating", cut);

    await expect(
      purgeDisconnectedDevice(db, await readSignedInAt(db)),
    ).rejects.toThrow("cut");
    db.meta.hook("creating").unsubscribe(cut);

    expect(await countRows(db)).toEqual(before);
    expect(await listPendingMutations(db)).toEqual(pending);
    expect(await readAccount(db)).toEqual(CAMILLE);
    // The server says it again at the next sync.
    expect(await purgeDisconnectedDevice(db, await readSignedInAt(db))).toBe(
      true,
    );
  });
});
