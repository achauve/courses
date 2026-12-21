/**
 * Migration 0007 (ticket #81): Normal and Long leave the databases that had
 * them, the way a deletion made in the application does, unless the
 * household made them its own. Devices run the real local database, sync
 * engine and routes; a device "on the previous version" is one whose
 * starting set still holds the four categories.
 */
import "fake-indexeddb/auto";

import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { listMigrations, migrate, MIGRATIONS_DIR } from "@/db/migrate";
import { openTestDatabase, type TestDatabase } from "@/db/testing";
import { countConflicts, listConflicts } from "@/lib/local-db/conflicts";
import type { LocalDb } from "@/lib/local-db/db";
import { addInitialCategories } from "@/lib/local-db/init";
import { countPendingMutations } from "@/lib/local-db/mutations";
import { createLocalStore, type LocalStore } from "@/lib/local-db/store";
import { createTestDb } from "@/lib/local-db/testing";
import {
  EVERY_INITIAL_CATEGORY,
  INITIAL_CATEGORIES,
  RETIRED_INITIAL_CATEGORIES,
  type InitialCategory,
} from "@/lib/model/initial-data";
import { newRowDefaults } from "@/lib/model/schema";
import { createSyncEngine, type SyncEngine } from "@/lib/sync/engine";
import { SYNC_PATHS } from "@/lib/sync/protocol";
import type { Session } from "@/server/auth/session";
import { createSyncRoutes } from "@/server/sync/http";

const MEMBER: Session = {
  userId: "a11ce000-0000-4000-8000-000000000001",
  displayName: "Alice",
};
const NIL = "00000000-0000-0000-0000-000000000000";
const RETIRING = "0007_retire_initial_categories.sql";

const [NORMAL, LONG] = RETIRED_INITIAL_CATEGORIES;
const ids = (categories: readonly InitialCategory[]) =>
  categories.map((category) => category.id).sort();

let database: TestDatabase;

/**
 * Applies every migration but `RETIRING`: a database of before, as far as
 * categories go. The later ones are applied too, since the code of today,
 * which the devices of these tests sync with, reads their columns.
 */
async function migrateBeforeRetiring(): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), "migrations-"));
  try {
    for (const name of await listMigrations()) {
      if (name === RETIRING) continue;
      await copyFile(path.join(MIGRATIONS_DIR, name), path.join(dir, name));
    }
    await migrate(database.client, dir);
  } finally {
    await rm(dir, { recursive: true });
  }
}

class Device {
  readonly db: LocalDb = createTestDb();
  readonly store: LocalStore = createLocalStore(this.db, {
    now: () => new Date("2026-12-18T10:00:00.000Z"),
  });
  readonly engine: SyncEngine;

  constructor() {
    const routes = createSyncRoutes(
      async () => ({ client: database.client, release: () => {} }),
      async () => MEMBER,
    );
    this.engine = createSyncEngine({
      db: this.db,
      fetch: (input, init) => {
        const target = String(input);
        return routes[target === SYNC_PATHS.push ? "push" : "pull"](
          new Request(`http://localhost:3000${target}`, init),
        );
      },
    });
  }

  /**
   * What the previous version of the application does when it opens, after
   * an installation or a sign-out: the four categories it knows, those the
   * device has never had, without any mutation.
   */
  async openPreviousVersion(): Promise<void> {
    const existing = await this.db.categories.bulkGet(
      ids(EVERY_INITIAL_CATEGORY),
    );
    const known = new Set(existing.flatMap((row) => (row ? [row.id] : [])));
    await this.db.categories.bulkAdd(
      EVERY_INITIAL_CATEGORY.filter(({ id }) => !known.has(id)).map(
        ({ id, label, color, icon }) => ({
          ...newRowDefaults(),
          id,
          label,
          color,
          icon,
        }),
      ),
    );
  }

  async sync(): Promise<void> {
    await this.engine.sync();
    expect(this.engine.getState().status).toBe("synced");
    expect(await countPendingMutations(this.db)).toBe(0);
  }

  async liveCategories(): Promise<string[]> {
    return (await this.db.categories.toArray())
      .filter((row) => row.deletedAt === null)
      .map((row) => row.id)
      .sort();
  }
}

async function serverCategories() {
  const { rows } = await database.client.query<{
    id: string;
    label: string;
    deleted: boolean;
    conflictKind: string | null;
    conflictBy: string | null;
    serverVersion: string;
  }>(
    `select id, label, deleted_at is not null as deleted,
       conflict_kind as "conflictKind", conflict_by as "conflictBy",
       server_version as "serverVersion"
     from categories order by id`,
  );
  return rows;
}

async function liveOnServer(): Promise<string[]> {
  return (await serverCategories())
    .filter((row) => !row.deleted)
    .map((row) => row.id);
}

async function journal() {
  const { rows } = await database.client.query(
    `select user_id as "userId", device_id as "deviceId", table_name as "table",
       row_id as "rowId", type, outcome, written_row_id as "writtenRowId"
     from sync_journal order by seq`,
  );
  return rows;
}

let device: Device;

beforeEach(async () => {
  database = await openTestDatabase();
  device = new Device();
});

afterEach(async () => {
  await device.db.delete();
  await database.close();
});

describe("a new database", () => {
  it("has Rapide and Froid only, Normal and Long deleted as by a gesture", async () => {
    await migrate(database.client);

    expect(await liveOnServer()).toEqual(ids(INITIAL_CATEGORIES));
    expect(
      (await serverCategories()).filter((row) => row.deleted).map((r) => r.id),
    ).toEqual(ids(RETIRED_INITIAL_CATEGORIES));
    expect(await journal()).toEqual(
      ids(RETIRED_INITIAL_CATEGORIES).map((id) =>
        expect.objectContaining({
          userId: NIL,
          deviceId: NIL,
          table: "categories",
          rowId: id,
          type: "delete",
          outcome: "applied",
          writtenRowId: id,
        }),
      ),
    );
  });

  it("gives a new device Rapide and Froid only", async () => {
    await migrate(database.client);
    await addInitialCategories(device.db);
    await device.sync();

    expect(await device.liveCategories()).toEqual(ids(INITIAL_CATEGORIES));
    expect(await countConflicts(device.db)).toBe(0);
  });
});

describe("a database that had the four categories", () => {
  beforeEach(async () => {
    await migrateBeforeRetiring();
  });

  it("loses Normal and Long, and so does a device at its next pull, without conflict", async () => {
    await device.openPreviousVersion();
    await device.sync();
    expect(await device.liveCategories()).toEqual(ids(EVERY_INITIAL_CATEGORY));

    await migrate(database.client);
    expect(await liveOnServer()).toEqual(ids(INITIAL_CATEGORIES));

    await device.sync();
    expect(await device.liveCategories()).toEqual(ids(INITIAL_CATEGORIES));
    expect(await countConflicts(device.db)).toBe(0);
    // The previous version opening again does not bring them back.
    await device.openPreviousVersion();
    expect(await device.liveCategories()).toEqual(ids(INITIAL_CATEGORIES));
  });

  it("leaves a category whose label, hue or pictogram the household changed", async () => {
    await device.openPreviousVersion();
    await device.store.categories.rename(NORMAL.id, "Normal du soir");
    await device.store.categories.update(LONG.id, { color: "plum" });
    await device.sync();
    const before = await serverCategories();

    await migrate(database.client);

    expect(await serverCategories()).toEqual(before);
    expect(await liveOnServer()).toEqual(ids(EVERY_INITIAL_CATEGORY));
  });

  it("leaves a category that carries a live dish, not one whose dishes are gone", async () => {
    await device.openPreviousVersion();
    await device.store.dishes.save({
      name: "Pot-au-feu",
      categoryIds: [LONG.id],
      ingredients: [],
    });
    const gone = await device.store.dishes.save({
      name: "Blanquette",
      categoryIds: [NORMAL.id],
      ingredients: [],
    });
    await device.store.dishes.remove(gone);
    await device.sync();

    await migrate(database.client);

    const rows = await serverCategories();
    expect(rows.find((row) => row.id === LONG.id)?.deleted).toBe(false);
    expect(rows.find((row) => row.id === NORMAL.id)?.deleted).toBe(true);
  });

  it("leaves a category that carries a conflict mention", async () => {
    await database.client.query(
      `update categories
       set conflict_kind = 'delete', conflict_by = $2, conflict_at = now()
       where id = $1`,
      [NORMAL.id, MEMBER.userId],
    );

    await migrate(database.client);

    const rows = await serverCategories();
    expect(rows.find((row) => row.id === NORMAL.id)?.deleted).toBe(false);
    expect(rows.find((row) => row.id === LONG.id)?.deleted).toBe(true);
  });

  it("leaves a category with a live copy in conflict, not one whose copy is gone", async () => {
    for (const [original, deleted] of [
      [NORMAL, false],
      [LONG, true],
    ] as const) {
      await database.client.query(
        `insert into categories (
           id, label, color, icon, conflict_of, conflict_kind, conflict_by,
           conflict_at, deleted_at
         ) values (
           gen_random_uuid(), $2, $3, $4, $1, 'edit', $5, now(),
           case when $6 then now() end
         )`,
        [
          original.id,
          `${original.label} bis`,
          original.color,
          original.icon,
          MEMBER.userId,
          deleted,
        ],
      );
    }

    await migrate(database.client);

    const rows = await serverCategories();
    expect(rows.find((row) => row.id === NORMAL.id)?.deleted).toBe(false);
    expect(rows.find((row) => row.id === LONG.id)?.deleted).toBe(true);
  });

  it("deletes a category whose link to a live dish was removed", async () => {
    await device.openPreviousVersion();
    const dish = await device.store.dishes.save({
      name: "Pot-au-feu",
      categoryIds: [LONG.id],
      ingredients: [],
    });
    await device.store.dishes.save({
      id: dish,
      name: "Pot-au-feu",
      categoryIds: [],
      ingredients: [],
    });
    await device.sync();

    await migrate(database.client);

    expect(await liveOnServer()).toEqual(ids(INITIAL_CATEGORIES));
  });

  it("is not undone by a device on the previous version that is new or signed out", async () => {
    await migrate(database.client);
    const before = await serverCategories();

    // Opened offline first: the four categories, locally, and nothing queued.
    await device.openPreviousVersion();
    expect(await countPendingMutations(device.db)).toBe(0);
    await device.sync();

    expect(await device.liveCategories()).toEqual(ids(INITIAL_CATEGORIES));
    expect(await countConflicts(device.db)).toBe(0);
    expect(await serverCategories()).toEqual(before);
  });

  it("keeps, flagged, a category a device on the previous version changed before its pull", async () => {
    await device.openPreviousVersion();
    await device.sync();
    await migrate(database.client);

    // Not pulled yet: Normal is still live on the device.
    await device.store.categories.update(NORMAL.id, { icon: "soup" });
    await device.store.categories.remove(LONG.id);
    await device.sync();

    const rows = await serverCategories();
    expect(rows.find((row) => row.id === NORMAL.id)).toMatchObject({
      deleted: false,
      conflictKind: "delete",
      conflictBy: NIL,
    });
    expect(rows.find((row) => row.id === LONG.id)?.deleted).toBe(true);
    // Deleted on both sides: no conflict for Long.
    const conflicts = await listConflicts(device.db);
    expect(conflicts.map((conflict) => conflict.row.id)).toEqual([NORMAL.id]);
    // Deleted by no member: the screen of the conflicts names nobody.
    expect(conflicts[0].byName).toBeNull();
  });
});
