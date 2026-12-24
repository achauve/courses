/**
 * Queue of pending mutations: what the household changed on this device and
 * that the server does not know yet (ADR 0001, § 6.2).
 *
 * Every write of the local store adds its mutations to the queue in the same
 * transaction as the rows it changes (see ./write). The sync engine (#18)
 * sends them in `seq` order and acknowledges them.
 */
import type { TableName } from "@/lib/model/tables";

import type { LocalDb } from "./db";

export const MUTATION_TYPES = ["create", "update", "delete"] as const;

export type MutationType = (typeof MUTATION_TYPES)[number];

export interface Mutation {
  /** Order in the queue, assigned by the local database. */
  seq: number;
  /** Unique identifier: the server ignores a mutation it has already seen. */
  id: string;
  /**
   * The gesture this mutation belongs to. Saving a dish writes several rows:
   * their mutations share one `batchId`, and count as one pending change.
   */
  batchId: string;
  table: TableName;
  rowId: string;
  type: MutationType;
  /**
   * Wanted values, by property name of the row.
   * - "create": every business field of the new row.
   * - "update": the changed fields only. Restoring a deleted row is an update
   *   that carries `deletedAt: null`.
   * - "delete": empty.
   */
  fields: Record<string, unknown>;
  /**
   * `serverVersion` of the row when the gesture was made; 0 for a row the
   * server has never sent. Frozen: it does not change while the mutation
   * waits.
   */
  baseVersion: number;
  /**
   * Highest `serverVersion` the device had received, all rows together, when
   * the gesture was made (its cursor). It tells the server what the device
   * could know of the other rows: a dish is not deleted "knowingly" if an
   * ingredient was added to it after this version.
   */
  knownVersion: number;
  /** When the gesture was made, on the clock of the device. */
  actedAt: string;
  /**
   * For the deletion of a dish of a meal: the row of the same dish in the
   * meal it was moved to (ticket #180). The server then makes what another
   * device did meanwhile on its articles follow it there.
   */
  movedTo?: string;
}

/** A mutation before the local database gives it its place in the queue. */
export type NewMutation = Omit<Mutation, "seq">;

/** Pending mutations, in the order they must be sent. */
export function listPendingMutations(
  db: LocalDb,
  limit?: number,
): Promise<Mutation[]> {
  const ordered = db.mutations.orderBy("seq");
  return (limit === undefined ? ordered : ordered.limit(limit)).toArray();
}

/** Number of mutations waiting to be sent. */
export function countPendingMutations(db: LocalDb): Promise<number> {
  return db.mutations.count();
}

/**
 * Number of pending changes as the household sees them: one per gesture,
 * however many rows the gesture wrote.
 */
export async function countPendingChanges(db: LocalDb): Promise<number> {
  return (await db.mutations.orderBy("batchId").uniqueKeys()).length;
}

/** Identifiers of the rows that have at least one pending mutation. */
export async function listPendingRowIds(db: LocalDb): Promise<Set<string>> {
  const rowIds = await db.mutations.orderBy("rowId").uniqueKeys();
  return new Set(rowIds as string[]);
}

/**
 * Removes mutations from the queue once the server has processed them
 * (applied, set aside as a conflict or rejected).
 */
export async function acknowledgeMutations(
  db: LocalDb,
  mutationIds: string[],
): Promise<void> {
  await db.mutations.where("id").anyOf(mutationIds).delete();
}
