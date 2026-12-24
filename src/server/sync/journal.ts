/**
 * The journal of writes (`sync_journal`): what makes a push idempotent and
 * what conflict detection reads (ADR 0001, § 6.1).
 */
import type { ConflictKind } from "@/lib/model/schema";
import type { TableName } from "@/lib/model/tables";
import type { MutationResult, PushedMutation } from "@/lib/sync/protocol";

import type { Db } from "./rows";

/** What processing a mutation did. */
export interface Outcome {
  status: MutationResult["status"];
  /** The row that now carries a conflict mention because of this mutation. */
  conflict?: { kind: ConflictKind; table: TableName; rowId: string };
  /** Row written, and the version it received; both empty if nothing was. */
  writtenRowId: string | null;
  serverVersion: number | null;
  /** Parent of the written row, for the tables owned by another one. */
  parentId: string | null;
  /**
   * What was really written in an existing row, when it is less than what
   * was sent: a field sent with the value the server already has is not a
   * write, and must not pass for one in front of a later mutation.
   */
  fields?: Record<string, unknown>;
  reason?: string;
  /** With a deletion: the row that takes over (`moves.ts`), once checked. */
  movedTo?: string;
}

/** A write found in the journal. */
export interface JournalEntry {
  type: PushedMutation["type"];
  outcome: MutationResult["status"];
  fields: Record<string, unknown>;
  userId: string;
  deviceId: string;
  actedAt: string;
  serverVersion: number;
}

const ENTRY_COLUMNS = `
  type,
  outcome,
  fields,
  user_id as "userId",
  device_id as "deviceId",
  to_char(acted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "actedAt",
  server_version::float8 as "serverVersion"
`;

/** A mutation already processed: the row it aimed at and the answer given. */
export interface Processed {
  table: TableName;
  rowId: string;
  /** The version of that row the device knew when it made the mutation. */
  baseVersion: number;
  result: MutationResult;
}

/** The answer already given to a mutation, if it has been processed before. */
export async function findProcessed(
  db: Db,
  mutationId: string,
): Promise<Processed | undefined> {
  const { rows } = await db.query<{
    outcome: MutationResult["status"];
    conflictKind: ConflictKind | null;
    conflictRowId: string | null;
    conflictTable: TableName | null;
    tableName: TableName;
    rowId: string;
    baseVersion: number;
    reason: string | null;
  }>(
    `select outcome, conflict_kind as "conflictKind",
            conflict_row_id as "conflictRowId",
            conflict_table as "conflictTable", table_name as "tableName",
            row_id as "rowId", base_version::float8 as "baseVersion", reason
     from sync_journal where mutation_id = $1`,
    [mutationId],
  );
  const entry = rows[0];
  if (entry === undefined) return undefined;
  const conflict =
    entry.conflictKind !== null &&
    entry.conflictRowId !== null &&
    entry.conflictTable !== null
      ? {
          kind: entry.conflictKind,
          table: entry.conflictTable,
          rowId: entry.conflictRowId,
        }
      : undefined;
  return {
    table: entry.tableName,
    rowId: entry.rowId,
    baseVersion: entry.baseVersion,
    result: {
      id: mutationId,
      status: entry.outcome,
      ...(conflict === undefined ? {} : { conflict }),
      ...(entry.reason === null ? {} : { reason: entry.reason }),
    },
  };
}

export async function record(
  db: Db,
  author: { userId: string; deviceId: string },
  mutation: PushedMutation,
  outcome: Outcome,
): Promise<void> {
  await db.query(
    `insert into sync_journal (
       mutation_id, user_id, device_id, table_name, row_id, parent_id, type,
       fields, base_version, known_version, outcome, conflict_kind,
       conflict_table, conflict_row_id, written_row_id, server_version,
       reason, acted_at, moved_to
     ) values (
       $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
       $17, $18, $19
     )`,
    [
      mutation.id,
      author.userId,
      author.deviceId,
      mutation.table,
      mutation.rowId,
      outcome.parentId,
      mutation.type,
      JSON.stringify(outcome.fields ?? mutation.fields),
      mutation.baseVersion,
      mutation.knownVersion,
      outcome.status,
      outcome.conflict?.kind ?? null,
      outcome.conflict?.table ?? null,
      outcome.conflict?.rowId ?? null,
      outcome.writtenRowId,
      outcome.serverVersion,
      outcome.reason ?? null,
      mutation.actedAt,
      outcome.movedTo ?? null,
    ],
  );
}

/**
 * Concurrent writes of a row: those recorded above the version the device
 * knew, by another device. Writes of the same device are never concurrent
 * with one another. `deviceId` null: those of every device.
 */
export async function concurrentWrites(
  db: Db,
  rowId: string,
  baseVersion: number,
  deviceId: string | null,
): Promise<JournalEntry[]> {
  const { rows } = await db.query<JournalEntry>(
    `select ${ENTRY_COLUMNS} from sync_journal
     where written_row_id = $1 and server_version > $2
       and ($3::uuid is null or device_id <> $3)
     order by server_version`,
    [rowId, baseVersion, deviceId],
  );
  return rows;
}

/**
 * True when another device wrote something else than a deletion in a child
 * of the row, above what this device had received.
 */
export async function hasConcurrentChildWrite(
  db: Db,
  parentId: string,
  knownVersion: number,
  deviceId: string,
): Promise<boolean> {
  const { rowCount } = await db.query(
    `select 1 from sync_journal
     where parent_id = $1 and server_version > $2 and device_id <> $3
       and type <> 'delete'
     limit 1`,
    [parentId, knownVersion, deviceId],
  );
  return (rowCount ?? 0) > 0;
}

/** The move that took a dish out of a meal. */
export interface Move {
  /** The row of the dish in the meal it left. */
  movedFrom: string;
  movedTo: string;
  deviceId: string;
  actedAt: string;
}

/** A move found by the meal it left. */
export interface Departure extends Move {
  serverVersion: number;
  /** What the device that moved the dish had received. */
  knownVersion: number;
}

/**
 * The first move that took a dish out of a meal after a version. An ordinary
 * deletion does not count: the dish came back before it could move.
 */
export async function findDeparture(
  db: Db,
  rowId: string,
  after: number,
): Promise<Departure | undefined> {
  const { rows } = await db.query<Departure>(
    `select row_id as "movedFrom", moved_to as "movedTo", ${ENTRY_COLUMNS},
            known_version::float8 as "knownVersion"
     from sync_journal
     where written_row_id = $1 and type = 'delete' and outcome = 'applied'
       and moved_to is not null and server_version > $2
     order by server_version
     limit 1`,
    [rowId, after],
  );
  return rows[0];
}

/**
 * Version at which a device last put a row in place; 0 if it never did. One
 * that found the row there already wrote nothing, and has no version of its
 * own: it counts from the last write before it.
 */
export async function lastPlacedBy(
  db: Db,
  rowId: string,
  deviceId: string,
): Promise<number> {
  const { rows } = await db.query<{ version: number }>(
    `select coalesce(max(coalesce(placed.server_version, (
              select earlier.server_version from sync_journal earlier
              where earlier.seq < placed.seq
                and earlier.server_version is not null
              order by earlier.seq desc
              limit 1
            ))), 0)::float8 as version
     from sync_journal placed
     where type <> 'delete' and device_id = $2
       and (written_row_id = $1
            or (row_id = $1 and written_row_id is null
                and outcome = 'applied'))`,
    [rowId, deviceId],
  );
  return rows[0]!.version;
}

/** A move into a meal; no version if the dish had left already. */
export interface MoveInto extends Move {
  serverVersion: number | null;
}

/** Every move that brought a dish in the meal of this row. */
export async function movesInto(db: Db, rowId: string): Promise<MoveInto[]> {
  const { rows } = await db.query<MoveInto>(
    `select row_id as "movedFrom", moved_to as "movedTo", ${ENTRY_COLUMNS}
     from sync_journal where moved_to = $1`,
    [rowId],
  );
  return rows;
}

/**
 * Whether a move put the dish in the meal it goes to, rather than find it
 * there: it was written before the deletion, in the same gesture. What the
 * server adds after it (`claimDestination`) does not count.
 */
export async function isPlacedByMove(
  db: Db,
  move: Pick<Departure, "movedTo" | "deviceId" | "actedAt" | "serverVersion">,
): Promise<boolean> {
  const { rowCount } = await db.query(
    `select 1 from sync_journal
     where row_id = $1 and device_id = $2 and acted_at = $3
       and type <> 'delete' and outcome <> 'rejected'
       and (server_version is null or server_version < $4)
     limit 1`,
    [move.movedTo, move.deviceId, move.actedAt, move.serverVersion],
  );
  return (rowCount ?? 0) > 0;
}

/**
 * Whether a row, deleted as a device sees it, left its meal by a move: what
 * the last deletion this device made or had received says.
 */
export async function leftByMove(
  db: Db,
  rowId: string,
  knownVersion: number,
  deviceId: string,
): Promise<boolean> {
  const { rows } = await db.query<{ isMove: boolean }>(
    `select moved_to is not null as "isMove" from sync_journal
     where row_id = $1 and type = 'delete' and outcome <> 'rejected'
       and (device_id = $3 or server_version <= $2)
     order by seq desc
     limit 1`,
    [rowId, knownVersion, deviceId],
  );
  return rows[0]?.isMove ?? false;
}

/**
 * Written by the server on the state of an article to buy again, with its
 * dish planned again (ticket #198): the reason it is journalled with.
 */
export const TO_BUY_AGAIN = "to_buy_again";

/** Whether the server made an article to buy again after a version. */
export async function isToBuyAgainSince(
  db: Db,
  rowId: string,
  version: number,
): Promise<boolean> {
  const { rowCount } = await db.query(
    `select 1 from sync_journal
     where written_row_id = $1 and reason = $2 and server_version > $3
     limit 1`,
    [rowId, TO_BUY_AGAIN, version],
  );
  return (rowCount ?? 0) > 0;
}

/** Version of the last deletion that moved a dish; 0 if there was none. */
export async function lastMoveVersion(db: Db): Promise<number> {
  const { rows } = await db.query<{ version: number }>(
    `select coalesce(max(server_version), 0)::float8 as version
     from sync_journal where moved_to is not null`,
  );
  return rows[0]!.version;
}
