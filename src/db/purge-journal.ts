/**
 * Purge of the journal of changes (ticket #253): the logic of
 * `pnpm db:purge-journal`, run at each deployment after the migrations.
 *
 * Only the mutations the server refused, once a device can no longer be
 * waiting for their answer. Those applied and the conflicts are never purged:
 * the conflict rule reads them, however old they are.
 *
 * It runs with the identity of the migrations: the application's own has no
 * right to delete here (`runtime-access.ts`). It is a clean-up, never a reason
 * to stop a deployment: whatever goes wrong is a warning. Nothing printed
 * holds a value of the database, an address or a name.
 */
import type { Client } from "pg";

import { inTransaction } from "./bounded";
import {
  DatabaseUrlError,
  connect,
  requireDirectDatabaseUrl,
} from "./connection";

export const REFUSED_KEPT_DAYS = 90;

/** Deletes the refused mutations that are too old; gives how many there were. */
export async function purgeJournal(
  client: Pick<Client, "query">,
  now: Date = new Date(),
): Promise<number> {
  const before = new Date(now.getTime() - REFUSED_KEPT_DAYS * 86_400_000);
  return inTransaction(client, async (db) => {
    const { rowCount } = await db.query(
      `delete from sync_journal
       where outcome = 'rejected' and received_at < $1`,
      [before],
    );
    return rowCount ?? 0;
  });
}

export interface PurgeDeps {
  open: () => Promise<Pick<Client, "query" | "end">>;
  log: (line: string) => void;
  warn: (line: string) => void;
}

export const defaultPurgeDeps: PurgeDeps = {
  open: async () => connect(requireDirectDatabaseUrl()),
  log: (line) => console.log(line),
  warn: (line) => console.warn(line),
};

/** Purges, and says so; never throws. */
export async function runPurge(
  deps: PurgeDeps = defaultPurgeDeps,
): Promise<void> {
  let client: Pick<Client, "query" | "end"> | undefined;
  try {
    client = await deps.open();
    const count = await purgeJournal(client);
    deps.log(`Journal: ${count} old refused mutation(s) purged.`);
  } catch (error) {
    // An address the code refused says why; anything else says nothing more.
    const reason = error instanceof DatabaseUrlError ? ` ${error.message}` : "";
    deps.warn(
      `Warning: the journal could not be purged. Nothing is lost, and the next deployment tries again.${reason}`,
    );
  } finally {
    await client?.end().catch(() => undefined);
  }
}
