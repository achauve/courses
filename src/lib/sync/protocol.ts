/**
 * Protocol between a device and the server (ADR 0001, § 6.2): what `push`
 * and `pull` carry. Shared by the routes and by the sync engine.
 */
import { z } from "zod";

import {
  CONFLICT_KINDS,
  ROW_SCHEMAS,
  idSchema,
  timestampSchema,
  type Dataset,
} from "@/lib/model/schema";
import { TABLE_NAMES, type TableName } from "@/lib/model/tables";

/**
 * Version of the protocol and of the rows it carries. Raise it when a device
 * running the previous code could no longer sync correctly.
 */
export const SYNC_SCHEMA_VERSION = 5;
/**
 * Oldest version the server still accepts. Version 2 had no free text
 * entries in meals: it would drop the rows of `mealNotes` from a pull and
 * still move its cursor past them, losing them for good.
 *
 * Version 3 without `shoppingDishes` (before ticket #91) is still accepted:
 * it drops their rows from a pull the same way, but only shows the list
 * without its dishes to plan, and the device reads everything again from
 * the beginning once it gets the code that knows the table (local database,
 * version 6, `readPullFrom`). Nothing it sends changes.
 *
 * Version 3 is no longer accepted since ticket #95: it refuses a whole pull
 * that holds a category with a pictogram it does not know (« carrot »), and
 * would stop receiving anything, with a plain sync error. It is told to
 * update instead (`426`), and keeps its queue. Version 4 holds an unknown
 * pictogram as it is: adding one no longer needs this.
 *
 * Version 4 without the link of a dish to its recipe (before ticket #92) is
 * still accepted: it drops the link from a pull, never sends it in a change,
 * and its creations without it are filled by the server (`addedLater`). Once
 * updated, version 7 of its local database reads everything again
 * (`readPullFrom`) to find the links it missed.
 *
 * Version 5 knows that a deleted dish may be replaced by another one (ticket
 * #275). Version 4 is no longer accepted since a screen merges dishes: it
 * would see the dish given up as deleted, and leave the ingredients of its
 * meals out of the shopping list without a word. It is told to update
 * instead (`426`), and keeps its queue.
 */
export const MIN_CLIENT_SCHEMA_VERSION = 5;

export const SYNC_PATHS = {
  push: "/api/sync/push",
  pull: "/api/sync/pull",
} as const;

/** Mutations sent in one request. The queue is sent in several if needed. */
export const PUSH_BATCH_SIZE = 200;
/** Rows returned by one pull. The device asks again while there are more. */
export const PULL_PAGE_SIZE = 500;

export const MUTATION_TYPES = ["create", "update", "delete"] as const;

const tableSchema = z.enum(TABLE_NAMES as [TableName, ...TableName[]]);

/** A mutation as a device sends it: its queue entry without the local keys. */
export const pushedMutationSchema = z.object({
  id: idSchema,
  table: tableSchema,
  rowId: idSchema,
  type: z.enum(MUTATION_TYPES),
  fields: z.record(z.string(), z.unknown()),
  /** `serverVersion` of the row when the gesture was made; 0 if unknown. */
  baseVersion: z.number().int().min(0),
  /**
   * Highest `serverVersion` the device had received, all rows together, when
   * the gesture was made: what it could know of the other rows.
   */
  knownVersion: z.number().int().min(0),
  actedAt: timestampSchema,
  /**
   * With the deletion of a dish of a meal: the row of the same dish in the
   * meal it was moved to (ticket #180). A hint, not a wish: beside the
   * fields, so that a server of before leaves it out, and dropped rather
   * than refused when it is not an identifier.
   */
  movedTo: idSchema.optional().catch(undefined),
});

export type PushedMutation = z.infer<typeof pushedMutationSchema>;

const schemaVersionSchema = z.number().int().min(0);

export const pushRequestSchema = z.object({
  schemaVersion: schemaVersionSchema,
  deviceId: idSchema,
  // Each mutation is validated on its own: an invalid one is rejected
  // without blocking the others.
  mutations: z.array(z.looseObject({ id: idSchema })).max(PUSH_BATCH_SIZE),
});

export const pullRequestSchema = z.object({
  schemaVersion: schemaVersionSchema,
  /** Highest `serverVersion` the device has received; 0 the first time. */
  cursor: z.number().int().min(0),
});

const rowRefSchema = z.object({ table: tableSchema, id: idSchema });

export type RowRef = z.infer<typeof rowRefSchema>;

/**
 * A row received that this version of the application cannot read (ticket
 * #219): not stored, only noted (`noteUnreadableRows`, `local-db/meta.ts`).
 */
export interface UnreadableRow {
  table: TableName;
  /** Empty when even the identifier cannot be read. */
  id: string;
  /** Its `serverVersion`; 1, the first one, when it cannot be read. */
  version: number;
  /** The first column refused; empty for the row as a whole. */
  column: string;
}

/** Rows by table; a table without rows may be left out. */
const rowsSchema = z.object(
  Object.fromEntries(
    TABLE_NAMES.map((table) => [table, z.array(ROW_SCHEMAS[table]).optional()]),
  ),
) as unknown as z.ZodType<Partial<Dataset>>;

export const MUTATION_STATUSES = ["applied", "conflict", "rejected"] as const;

const mutationResultSchema = z.object({
  id: idSchema,
  /**
   * - "applied": written, or nothing to write.
   * - "conflict": nothing was lost, but a row now carries a conflict mention.
   * - "rejected": refused for good; the device drops it and takes the state
   *   of the server.
   * In the three cases the mutation is done with: the device removes it from
   * its queue.
   */
  status: z.enum(MUTATION_STATUSES),
  /** The row that carries the conflict mention. */
  conflict: z
    .object({
      kind: z.enum(CONFLICT_KINDS),
      table: tableSchema,
      rowId: idSchema,
    })
    .optional(),
  reason: z.string().optional(),
});

export type MutationResult = z.infer<typeof mutationResultSchema>;

export const pushResponseSchema = z.object({
  /** One result per mutation received, in the same order. */
  results: z.array(mutationResultSchema),
  /** Current state of every row the mutations aimed at or wrote. */
  rows: rowsSchema,
  /** Rows aimed at that do not exist on the server. */
  missing: z.array(rowRefSchema),
});

export type PushResponse = z.infer<typeof pushResponseSchema>;

/** Someone who syncs, with the name their session gives. */
export const memberSchema = z.object({
  id: idSchema,
  displayName: z.string().min(1),
});

export type Member = z.infer<typeof memberSchema>;

export const pullResponseSchema = z.object({
  /** Rows above the cursor, deleted ones included. */
  rows: rowsSchema,
  /** Cursor to send next time. */
  cursor: z.number().int().min(0),
  /** True when more rows are waiting above the new cursor. */
  hasMore: z.boolean(),
  /**
   * Everyone the server has seen sync, to name the author of a conflict
   * (`conflictBy`). Always sent by the server; absent only in tests.
   */
  members: z.array(memberSchema).optional(),
});

export type PullResponse = z.infer<typeof pullResponseSchema>;

/** The rows as they come: each one is then read on its own (`readRows`). */
const receivedRowsSchema = z.object(
  Object.fromEntries(
    TABLE_NAMES.map((table) => [table, z.array(z.unknown()).optional()]),
  ),
) as unknown as z.ZodType<Partial<Record<TableName, unknown[]>>>;

/** The answers as a device reads them: whole but for their rows. */
export const receivedPushSchema = z.object({
  ...pushResponseSchema.shape,
  rows: receivedRowsSchema,
});
export const receivedPullSchema = z.object({
  ...pullResponseSchema.shape,
  rows: receivedRowsSchema,
});

/** The first column of a row that is refused, or the row once read. */
function readRow(table: TableName, row: unknown) {
  try {
    const { data, error } = ROW_SCHEMAS[table].safeParse(row);
    return error === undefined
      ? { data }
      : { column: String(error.issues[0]?.path[0] ?? "") };
  } catch {
    // A text no identifier can be derived from.
    return { column: "" };
  }
}

/**
 * Reads the rows of an answer one by one: one that this version cannot read
 * does not hold back the others.
 */
export function readRows(received: Partial<Record<TableName, unknown[]>>): {
  rows: Partial<Dataset>;
  unreadable: UnreadableRow[];
} {
  const rows: Partial<Record<TableName, unknown[]>> = {};
  const unreadable: UnreadableRow[] = [];
  for (const table of TABLE_NAMES) {
    for (const row of received[table] ?? []) {
      const { data, column } = readRow(table, row);
      if (column === undefined) {
        (rows[table] ??= []).push(data);
        continue;
      }
      const { id, serverVersion } = (row ?? {}) as Record<string, unknown>;
      const version = Number.isSafeInteger(serverVersion)
        ? Math.max(1, serverVersion as number)
        : 1;
      const known = typeof id === "string" ? id : "";
      unreadable.push({ table, id: known, version, column });
    }
  }
  return { rows: rows as Partial<Dataset>, unreadable };
}

/** Error codes of the sync routes, in the `error` property of the answer. */
export const SYNC_ERRORS = {
  unauthenticated: "unauthenticated",
  forbiddenOrigin: "forbidden_origin",
  invalidRequest: "invalid_request",
  tooLarge: "too_large",
  /** With `retryAfter`, in seconds: the same call may go by then. */
  tooManyRequests: "too_many_requests",
  clientTooOld: "client_too_old",
  unavailable: "unavailable",
} as const;
