/**
 * The length of the planned period (ticket #127), on the server: the
 * migration, what a push accepts, and how it gets along with the devices
 * still on the previous version of the application, which know nothing of
 * it: their creations of the settings leave it out, their choices of the
 * default store never send it.
 */
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { listMigrations, migrate, MIGRATIONS_DIR } from "@/db/migrate";
import { openTestDatabase, type TestDatabase } from "@/db/testing";
import { householdSettingsId, newId } from "@/lib/model/ids";
import { pullResponseSchema } from "@/lib/sync/protocol";

import { readChanges } from "./pull";
import {
  ALICE,
  BOB,
  TestDevice,
  at,
  fields,
  householdSettings,
  openSyncDatabase,
  readRow,
  statuses,
} from "./testing";

const SETTINGS = householdSettingsId();

describe("the migration", () => {
  let database: TestDatabase;

  beforeEach(async () => {
    database = await openTestDatabase();
    return () => database.close();
  });

  /** Applies the migrations before the length: a database of before. */
  async function migrateBefore(): Promise<void> {
    const dir = await mkdtemp(path.join(tmpdir(), "migrations-"));
    try {
      for (const name of await listMigrations()) {
        if (name.endsWith("_household_plan_length.sql")) break;
        await copyFile(path.join(MIGRATIONS_DIR, name), path.join(dir, name));
      }
      await migrate(database.client, dir);
    } finally {
      await rm(dir, { recursive: true });
    }
  }

  it("gives no length to the settings of before", async () => {
    await migrateBefore();
    await database.client.query(
      "insert into household_settings (id, default_store_chosen_at) values ($1, now())",
      [SETTINGS],
    );

    await migrate(database.client);

    const { rows } = await database.client.query(
      "select plan_length, plan_length_chosen_at from household_settings",
    );
    expect(rows).toEqual([{ plan_length: null, plan_length_chosen_at: null }]);
  });

  it("lets the previous server write the settings without it, and refuses a length out of a month", async () => {
    await migrate(database.client);

    // As the server of the previous version would, after a rollback.
    await database.client.query(
      "insert into household_settings (id, default_store_chosen_at) values ($1, now())",
      [SETTINGS],
    );
    await database.client.query(
      "update household_settings set default_store_chosen_at = now()",
    );
    for (const length of [0, 32]) {
      await expect(
        database.client.query(
          "update household_settings set plan_length = $1",
          [length],
        ),
      ).rejects.toThrow(/check constraint/);
    }
    await database.client.query(
      "update household_settings set plan_length = 21",
    );
  });
});

describe("pushes and pulls", () => {
  let database: TestDatabase;
  /** On the version of today. */
  let alice: TestDevice;
  /** On the previous version. */
  let bob: TestDevice;

  beforeAll(async () => {
    database = await openSyncDatabase();
  });

  afterAll(async () => {
    await database.close();
  });

  beforeEach(async () => {
    await database.client.query("delete from household_settings");
    alice = new TestDevice(database, ALICE);
    bob = new TestDevice(database, BOB);
  });

  /** The settings as this version creates them: both groups, one empty. */
  const length = (planLength: number, chosenAt: string) => ({
    defaultStoreId: null,
    defaultStoreChosenAt: null,
    planLength,
    planLengthChosenAt: chosenAt,
  });

  it("stores the length, and gives it to the other devices", async () => {
    await alice.apply(
      alice.create("householdSettings", SETTINGS, length(15, at("09:00"))),
    );
    await alice.sync();
    await alice.apply(
      alice.update(
        "householdSettings",
        SETTINGS,
        { planLength: 10, planLengthChosenAt: at("09:30") },
        { at: at("09:30") },
      ),
    );

    expect(
      await readRow(database, "householdSettings", SETTINGS),
    ).toMatchObject({ planLength: 10, planLengthChosenAt: at("09:30") });
    const response = await readChanges(database.client, 0);
    expect(response.rows.householdSettings).toEqual([
      expect.objectContaining({ planLength: 10 }),
    ]);
    expect(pullResponseSchema.parse(response)).toEqual(response);
  });

  it.each([[0], [32], [7.5], ["7"]])(
    "refuses the length %j",
    async (planLength) => {
      const creation = alice.create("householdSettings", SETTINGS, {
        ...length(7, at("09:00")),
        planLength,
      });

      const response = await alice.push([creation]);

      expect(response.results).toEqual([
        {
          id: creation.id,
          status: "rejected",
          reason: "invalid_row:planLength",
        },
      ]);
    },
  );

  it("gives no length to the settings a device on the previous version creates", async () => {
    const storeId = newId();
    const settings = householdSettings(storeId, at("09:00"));

    await bob.apply(
      bob.create("stores", storeId, fields.store("Marché")),
      bob.create("householdSettings", settings.id, settings.fields),
    );

    expect(
      await readRow(database, "householdSettings", SETTINGS),
    ).toMatchObject({
      defaultStoreId: storeId,
      planLength: null,
      planLengthChosenAt: null,
    });
  });

  it("lets a device on the previous version choose the default store without touching the length", async () => {
    const storeId = newId();
    await alice.apply(
      alice.create("stores", storeId, fields.store("Marché")),
      alice.create("householdSettings", SETTINGS, length(14, at("10:00"))),
    );
    await bob.sync();
    // Its creation, offline, of a row it did not know: the length stays.
    const settings = householdSettings(storeId, at("10:05"));

    const response = await bob.push([
      bob.create("householdSettings", settings.id, settings.fields, {
        at: at("10:05"),
      }),
      bob.update(
        "householdSettings",
        SETTINGS,
        { defaultStoreId: null, defaultStoreChosenAt: at("10:10") },
        { at: at("10:10") },
      ),
    ]);

    expect(statuses(response)).toEqual(["applied", "applied"]);
    expect(
      await readRow(database, "householdSettings", SETTINGS),
    ).toMatchObject({
      defaultStoreId: null,
      planLength: 14,
      planLengthChosenAt: at("10:00"),
    });
  });
});
