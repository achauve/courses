import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { LocalDb } from "./db";
import {
  DeviceLockedError,
  markSessionRefused,
  readDeviceLock,
  readDeviceSetting,
  readRegularChecks,
  readSignedInAt,
  refuseIfLocked,
  storeAccount,
  storeDeviceSetting,
  storeRegularCheck,
} from "./meta";
import { countPendingMutations } from "./mutations";
import { purgeDevice } from "./purge";
import { createLocalStore } from "./store";
import { createTestDb, TEST_ACCOUNT } from "./testing";

let db: LocalDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await db.delete();
});

describe("settings of the device", () => {
  it("are kept in the local database, and forgotten when set to null", async () => {
    expect(await readDeviceSetting(db, "shopping.hide-taken")).toBeNull();

    await storeDeviceSetting(db, "shopping.hide-taken", "1");
    expect(await readDeviceSetting(db, "shopping.hide-taken")).toBe("1");
    expect(await db.meta.get("setting:shopping.hide-taken")).toBeDefined();

    await storeDeviceSetting(db, "shopping.hide-taken", null);
    expect(await readDeviceSetting(db, "shopping.hide-taken")).toBeNull();
    expect(await db.meta.get("setting:shopping.hide-taken")).toBeUndefined();
  });

  it("go with everything else when signing out, and are refused after", async () => {
    await storeDeviceSetting(db, "shopping.last-store", "store-1");

    await purgeDevice(db, { revocationPending: false });

    expect(await readDeviceSetting(db, "shopping.last-store")).toBeNull();
    await expect(
      storeDeviceSetting(db, "shopping.last-store", "store-1"),
    ).rejects.toBeInstanceOf(DeviceLockedError);
    expect(await readDeviceSetting(db, "shopping.last-store")).toBeNull();
  });
});

describe("the regular items ticked today (ticket #164)", () => {
  const TODAY = "2026-12-21";
  const TOMORROW = "2026-12-22";

  it("are kept for the day, without a mutation, and none is left the next one", async () => {
    await storeRegularCheck(db, TODAY, "r1", true);
    await storeRegularCheck(db, TODAY, "r2", true);
    await storeRegularCheck(db, TODAY, "r1", false);
    expect(await readRegularChecks(db, TODAY)).toEqual(["r2"]);
    expect(await countPendingMutations(db)).toBe(0);

    expect(await readRegularChecks(db, TOMORROW)).toEqual([]);
    await storeRegularCheck(db, TOMORROW, "r3", true);
    expect(await readRegularChecks(db, TOMORROW)).toEqual(["r3"]);
  });

  it("reads anything else as none", async () => {
    for (const value of [null, "r1", { day: TODAY }, { ids: ["r1"] }]) {
      await db.meta.put({ key: "regularChecks", value });
      expect(await readRegularChecks(db, TODAY)).toEqual([]);
    }
  });

  it("go when signing out, and are refused after", async () => {
    await storeRegularCheck(db, TODAY, "r1", true);
    await purgeDevice(db, { revocationPending: false });
    expect(await readRegularChecks(db, TODAY)).toEqual([]);
    await expect(
      storeRegularCheck(db, TODAY, "r1", true),
    ).rejects.toBeInstanceOf(DeviceLockedError);
  });
});

describe("the lock of the device (ticket #116)", () => {
  it("is closed on a device that never signed in, and refuses every write", async () => {
    const fresh = createTestDb({ signedIn: false });
    try {
      expect(await readDeviceLock(fresh)).toBe("neverSignedIn");
      await expect(
        createLocalStore(fresh).dishes.save({
          name: "Dahl",
          categoryIds: [],
          ingredients: [],
        }),
      ).rejects.toBeInstanceOf(DeviceLockedError);
      await expect(
        storeDeviceSetting(fresh, "shopping.hide-taken", "1"),
      ).rejects.toBeInstanceOf(DeviceLockedError);
      expect(await fresh.dishes.count()).toBe(0);
      expect(await countPendingMutations(fresh)).toBe(0);

      await storeAccount(fresh, TEST_ACCOUNT);
      expect(await readDeviceLock(fresh)).toBe("open");
    } finally {
      await fresh.delete();
    }
  });

  it("closes when the server refuses the session, and erases nothing", async () => {
    const store = createLocalStore(db);
    await store.dishes.save({ name: "Dahl", categoryIds: [], ingredients: [] });
    await storeDeviceSetting(db, "shopping.hide-taken", "1");
    const signedInAt = await readSignedInAt(db);

    expect(await markSessionRefused(db, signedInAt)).toBe(true);

    expect(await readDeviceLock(db)).toBe("sessionRefused");
    await expect(refuseIfLocked(db)).rejects.toMatchObject({
      lock: "sessionRefused",
    });
    await expect(
      store.dishes.save({ name: "Soupe", categoryIds: [], ingredients: [] }),
    ).rejects.toBeInstanceOf(DeviceLockedError);
    // Out of sight, but all there: the data, the queue, the settings.
    expect(await db.dishes.count()).toBe(1);
    expect(await countPendingMutations(db)).toBe(1);
    expect(await readDeviceSetting(db, "shopping.hide-taken")).toBe("1");
  });

  it("opens again with the next sign-in, the queue as it was", async () => {
    await createLocalStore(db).dishes.save({
      name: "Dahl",
      categoryIds: [],
      ingredients: [],
    });
    await markSessionRefused(db, await readSignedInAt(db));

    await storeAccount(db, TEST_ACCOUNT, new Date("2026-12-22T10:00:00Z"));

    expect(await readDeviceLock(db)).toBe("open");
    expect(await countPendingMutations(db)).toBe(1);
  });

  it("ignores a refusal of the previous sign-in, answered after the next one", async () => {
    await storeAccount(db, TEST_ACCOUNT, new Date("2026-12-22T10:00:00Z"));
    const before = await readSignedInAt(db);
    await storeAccount(db, TEST_ACCOUNT, new Date("2026-12-22T10:05:00Z"));

    expect(await markSessionRefused(db, before)).toBe(false);
    expect(await readDeviceLock(db)).toBe("open");
  });

  it("is signed out after a purge, whatever the refusal before", async () => {
    await markSessionRefused(db, await readSignedInAt(db));
    await purgeDevice(db, { revocationPending: false });

    expect(await readDeviceLock(db)).toBe("signedOut");
    expect(await markSessionRefused(db, null)).toBe(false);
    expect(await readDeviceLock(db)).toBe("signedOut");
  });
});
