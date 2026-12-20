import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { LocalDb } from "./db";
import {
  DeviceSignedOutError,
  readDeviceSetting,
  storeDeviceSetting,
} from "./meta";
import { purgeDevice } from "./purge";
import { createTestDb } from "./testing";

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
    expect(await db.meta.count()).toBe(0);
  });

  it("go with everything else when signing out, and are refused after", async () => {
    await storeDeviceSetting(db, "shopping.last-store", "store-1");

    await purgeDevice(db, { revocationPending: false });

    expect(await readDeviceSetting(db, "shopping.last-store")).toBeNull();
    await expect(
      storeDeviceSetting(db, "shopping.last-store", "store-1"),
    ).rejects.toBeInstanceOf(DeviceSignedOutError);
    expect(await readDeviceSetting(db, "shopping.last-store")).toBeNull();
  });
});
