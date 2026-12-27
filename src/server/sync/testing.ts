/** Helpers of the sync tests that run against a real Postgres. */
import type { Client } from "pg";

import { migrate } from "@/db/migrate";
import { openTestDatabase, type TestDatabase } from "@/db/testing";
import {
  dishCategoryId,
  householdSettingsId,
  mealDishId,
  newId,
  plannedShoppingItemId,
  shoppingDishId,
  type MealSlot,
} from "@/lib/model/ids";
import {
  TABLES,
  TABLE_NAMES,
  toSqlName,
  type TableName,
} from "@/lib/model/tables";
import type {
  MutationResult,
  PushResponse,
  PushedMutation,
} from "@/lib/sync/protocol";
import type { Session } from "@/server/auth/session";

import { processPush } from "./push";
import { readRows, type ServerRow } from "./rows";

/** Clock of the server in the tests: later than every gesture, unless said. */
/** The request a page of the application makes: a browser adds the origin. */
export function browserRequest(path: string, init?: RequestInit): Request {
  const origin = "http://localhost:3000";
  const headers = new Headers(init?.headers);
  headers.set("host", "localhost:3000");
  headers.set("origin", origin);
  return new Request(`${origin}${path}`, { ...init, headers });
}

export const SERVER_NOW = new Date("2026-12-20T20:00:00.000Z");

export const ALICE: Session = {
  userId: "a11ce000-0000-4000-8000-000000000001",
  displayName: "Alice",
};
export const BOB: Session = {
  userId: "b0b00000-0000-4000-8000-000000000002",
  displayName: "Bob",
};
/** A third member of the household (ticket #135). */
export const SAM: Session = {
  userId: "5a500000-0000-4000-8000-000000000003",
  displayName: "Sam",
};

/** A time of the test day, on the clock of a device. */
export function at(time: string): string {
  return `2026-12-20T${time}:00.000Z`;
}

export async function openSyncDatabase(): Promise<TestDatabase> {
  const database = await openTestDatabase();
  await migrate(database.client);
  return database;
}

interface GestureOptions {
  /** Time of the gesture on the device; defaults to a fixed time. */
  at?: string;
  id?: string;
}

/**
 * A device as the server sees it: what it knew of the server the last time
 * it synchronised, and the mutations it builds from that knowledge while
 * offline.
 */
export class TestDevice {
  readonly id = newId();
  private known = 0;
  private readonly bases = new Map<string, number>();

  /**
   * `application` is the connection that pushes go through: by default the
   * one of the test, which owns the schema; a test of the rights of the
   * application gives the connection of its database user (ticket #252).
   * The state of the server is always read through the test's own connection.
   */
  constructor(
    private readonly database: TestDatabase,
    readonly session: Session,
    private readonly application: Client = database.client,
  ) {}

  /** Receives the whole state of the server, like a pull does. */
  async sync(): Promise<void> {
    for (const table of TABLE_NAMES) {
      const { rows } = await this.database.client.query<{
        id: string;
        version: number;
      }>(
        `select id, server_version::float8 as version from ${TABLES[table].sqlName}`,
      );
      for (const row of rows) {
        this.bases.set(row.id, row.version);
        this.known = Math.max(this.known, row.version);
      }
    }
  }

  private mutation(
    type: PushedMutation["type"],
    table: TableName,
    rowId: string,
    fields: Record<string, unknown>,
    options: GestureOptions,
  ): PushedMutation {
    return {
      id: options.id ?? newId(),
      table,
      rowId,
      type,
      fields,
      baseVersion: this.bases.get(rowId) ?? 0,
      knownVersion: this.known,
      actedAt: options.at ?? at("10:00"),
    };
  }

  create(
    table: TableName,
    rowId: string,
    fields: Record<string, unknown>,
    options: GestureOptions = {},
  ): PushedMutation {
    return this.mutation("create", table, rowId, fields, options);
  }

  update(
    table: TableName,
    rowId: string,
    fields: Record<string, unknown>,
    options: GestureOptions = {},
  ): PushedMutation {
    return this.mutation("update", table, rowId, fields, options);
  }

  remove(
    table: TableName,
    rowId: string,
    options: GestureOptions = {},
  ): PushedMutation {
    return this.mutation("delete", table, rowId, {}, options);
  }

  push(
    mutations: { id: string }[],
    now: Date = SERVER_NOW,
  ): Promise<PushResponse> {
    return processPush(this.application, {
      session: this.session,
      deviceId: this.id,
      mutations,
      now,
    });
  }

  /** Pushes mutations that must all be applied without conflict. */
  async apply(...mutations: PushedMutation[]): Promise<void> {
    const { results } = await this.push(mutations);
    const refused = results.filter((result) => result.status !== "applied");
    if (refused.length > 0) {
      throw new Error(`Not applied: ${JSON.stringify(refused)}`);
    }
  }
}

export function statuses(response: PushResponse): MutationResult["status"][] {
  return response.results.map((result) => result.status);
}

export async function readRow(
  database: TestDatabase,
  table: TableName,
  id: string,
): Promise<ServerRow | undefined> {
  return (await readRows(database.client, table, [id]))[0];
}

/** Rows of a table that match a column, copies included, oldest first. */
export async function rowsWhere(
  database: TestDatabase,
  table: TableName,
  column: string,
  value: string,
): Promise<ServerRow[]> {
  const { rows } = await database.client.query<{ id: string }>(
    `select id from ${TABLES[table].sqlName} where ${toSqlName(column)} = $1`,
    [value],
  );
  return readRows(
    database.client,
    table,
    rows.map((row) => row.id),
  );
}

// --- Fields of the rows the tests create ----------------------------------

export const fields = {
  dish: (name: string) => ({ name }),
  category: (label: string, color = "plum", icon: string | null = null) => ({
    label,
    color,
    icon,
  }),
  store: (label: string, position = 1) => ({ label, position }),
  regularItem: (
    label: string,
    storeId: string | null = null,
    position = 1,
    positionChosenAt = at("08:00"),
  ) => ({ label, storeId, position, positionChosenAt }),
  mealNote: (date: string, slot: MealSlot, label: string) => ({
    date,
    slot,
    label,
  }),
  mealRemark: (date: string, slot: MealSlot, label: string) => ({
    date,
    slot,
    label,
  }),
  ingredient: (dishId: string, label: string, position = 1) => ({
    dishId,
    label,
    position,
    defaultStoreId: null,
  }),
  manualItem: (label: string) => ({
    kind: "manual",
    label,
    mealDishId: null,
    dishIngredientId: null,
    storeId: null,
    storeOverridden: false,
    checked: false,
    checkedAt: null,
  }),
};

export function mealDish(date: string, slot: MealSlot, dishId: string) {
  return {
    id: mealDishId(date, slot, dishId),
    fields: { date, slot, dishId },
  };
}

export function dishCategory(dishId: string, categoryId: string) {
  return {
    id: dishCategoryId(dishId, categoryId),
    fields: { dishId, categoryId },
  };
}

/** The state of a planned dish without ingredient in the list. */
export function shoppingDish(
  mealDishRowId: string,
  checked: boolean,
  checkedAt: string | null,
) {
  return {
    id: shoppingDishId(mealDishRowId),
    fields: {
      mealDishId: mealDishRowId,
      storeId: null,
      storeOverridden: false,
      checked,
      checkedAt,
    },
  };
}

/** The settings of the household, with the default store chosen at `chosenAt`. */
export function householdSettings(
  defaultStoreId: string | null,
  chosenAt: string,
) {
  return {
    id: householdSettingsId(),
    fields: { defaultStoreId, defaultStoreChosenAt: chosenAt },
  };
}

export function plannedItem(
  mealDishRowId: string,
  dishIngredientId: string,
  checked: boolean,
  checkedAt: string | null,
) {
  return {
    id: plannedShoppingItemId(mealDishRowId, dishIngredientId),
    fields: {
      kind: "planned",
      label: null,
      mealDishId: mealDishRowId,
      dishIngredientId,
      storeId: null,
      storeOverridden: false,
      checked,
      checkedAt,
    },
  };
}
