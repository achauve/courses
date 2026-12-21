import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { applyPullResponse, applyPushResponse } from "@/lib/sync/apply";
import { INITIAL_CATEGORIES } from "@/lib/model/initial-data";
import { newRowDefaults } from "@/lib/model/schema";
import { TABLE_NAMES } from "@/lib/model/tables";

import { createLocalDb, type LocalDb } from "./db";
import {
  advanceCursor,
  DeviceSignedOutError,
  markSessionRevoked,
  readAccount,
  readCursor,
  readDeviceId,
  readSignedOut,
  storeAccount,
  storeMembers,
} from "./meta";
import { listPendingMutations } from "./mutations";
import { purgeDevice } from "./purge";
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
      DeviceSignedOutError,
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
      DeviceSignedOutError,
    );

    expect(await db.stores.count()).toBe(0);
    expect(await readCursor(db)).toBe(0);
  });

  it("drops a push answer that arrives afterwards", async () => {
    await expect(
      applyPushResponse(otherTab, [], { results: [], rows: {}, missing: [] }),
    ).rejects.toThrow(DeviceSignedOutError);
  });

  it("creates no device identifier", async () => {
    await expect(readDeviceId(otherTab)).rejects.toThrow(DeviceSignedOutError);
    expect(await db.meta.count()).toBe(1);
  });
});
