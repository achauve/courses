import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Client } from "pg";

export const MIGRATIONS_DIR = fileURLToPath(
  new URL("./migrations", import.meta.url),
);

/**
 * A migration that failed. Its message holds only the name of the file (ours);
 * what the database said is in `cause` and is never printed whole: see
 * formatMigrationFailure.
 */
export class MigrationError extends Error {
  constructor(
    readonly migration: string,
    cause: unknown,
  ) {
    super(`Migration ${migration} failed`, { cause });
    this.name = "MigrationError";
  }
}

/** Arbitrary key of the advisory lock that serialises concurrent runs. */
const MIGRATION_LOCK = 4_930_901;

/** Migration files of a directory, in the order they are applied. */
export async function listMigrations(dir = MIGRATIONS_DIR): Promise<string[]> {
  const files = await readdir(dir);
  return files.filter((file) => file.endsWith(".sql")).sort();
}

/**
 * Applies the migrations that have not run yet, each in its own transaction,
 * and records them in `schema_migrations`. Returns the names applied.
 * A migration file, once merged, is never edited: add a new one instead.
 */
export async function migrate(
  client: Client,
  dir = MIGRATIONS_DIR,
): Promise<string[]> {
  await client.query("select pg_advisory_lock($1)", [MIGRATION_LOCK]);
  try {
    await client.query(`
      create table if not exists schema_migrations (
        name text primary key,
        applied_at timestamptz not null default now()
      )
    `);
    const { rows } = await client.query<{ name: string }>(
      "select name from schema_migrations",
    );
    const applied = new Set(rows.map((row) => row.name));

    const newlyApplied: string[] = [];
    for (const name of await listMigrations(dir)) {
      if (applied.has(name)) continue;
      const sql = await readFile(path.join(dir, name), "utf8");
      await client.query("begin");
      try {
        await client.query(sql);
        await client.query("insert into schema_migrations (name) values ($1)", [
          name,
        ]);
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        throw new MigrationError(name, error);
      }
      newlyApplied.push(name);
    }
    return newlyApplied;
  } finally {
    await client.query("select pg_advisory_unlock($1)", [MIGRATION_LOCK]);
  }
}
