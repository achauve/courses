/**
 * How long the server lets the database work for a request (ticket #253).
 *
 * The limits are set with `set local`, in the transaction they bound: they
 * end with it. Nothing else would do with the pooler of the host (PgBouncer in
 * transaction mode), which hands the same connection to someone else after
 * each transaction: a plain `set` would follow it there.
 *
 * Past a limit, Postgres cancels the statement and the transaction is undone:
 * the route answers that it is unavailable, and a device sends the same
 * mutations again.
 */
import type { ClientBase } from "pg";

import { getPool } from "./pool";

type Db = Pick<ClientBase, "query">;

/**
 * The longest a statement may take, waiting for a lock included. All of them
 * read or write a few rows by an index: it is reached only when something is
 * wrong.
 */
export const STATEMENT_TIMEOUT_MS = 5_000;
/**
 * The longest a push waits for its turn. Pushes go one at a time, and a full
 * one holds the lock for much longer than a statement takes.
 */
export const PUSH_LOCK_TIMEOUT_MS = 15_000;
/**
 * The longest a transaction may stay open with nothing to do: a function the
 * host froze or stopped would keep its locks otherwise.
 */
export const IDLE_TRANSACTION_TIMEOUT_MS = 10_000;

// `set` takes no parameter: the values are the constants above, never an input.
const statementTimeout = (ms: number) => `set local statement_timeout = ${ms}`;

/** Begins a bounded transaction, in one round trip. */
export async function beginBounded(
  db: Db,
  options: { mode?: string; statementTimeoutMs?: number } = {},
): Promise<void> {
  const begin = options.mode === undefined ? "begin" : `begin ${options.mode}`;
  await db.query(
    [
      begin,
      statementTimeout(options.statementTimeoutMs ?? STATEMENT_TIMEOUT_MS),
      `set local idle_in_transaction_session_timeout = ${IDLE_TRANSACTION_TIMEOUT_MS}`,
    ].join("; "),
  );
}

/** Changes the limit of the statements that follow, in the same transaction. */
export async function limitStatements(db: Db, ms: number): Promise<void> {
  await db.query(statementTimeout(ms));
}

/**
 * The same database, each statement in a bounded transaction of its own: for
 * the code that runs them one at a time and relies on each being kept,
 * whatever happens to the next (a try of a code that is spent, a session that
 * is ended).
 */
export function oneByOne(db: Db): Db {
  const query = async (...args: Parameters<ClientBase["query"]>) => {
    await beginBounded(db);
    let result: unknown;
    try {
      result = await db.query(...args);
      await db.query("commit");
    } catch (error) {
      // On a connection that is lost, the first error is the one to tell.
      await db.query("rollback").catch(() => {});
      throw error;
    }
    return result;
  };
  return { query } as unknown as Db;
}

/** The same, each statement on a connection taken from the pool for it. */
export function poolOneByOne(): Db {
  const query = async (...args: Parameters<ClientBase["query"]>) => {
    const client = await getPool().connect();
    try {
      return await oneByOne(client).query(...args);
    } finally {
      client.release();
    }
  };
  return { query } as unknown as Db;
}
