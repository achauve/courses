/**
 * The database identity of the running application (ticket #252).
 *
 * The migrations run with the identity that owns the schema
 * (DATABASE_URL_UNPOOLED). The application, in production, can run with another
 * one (DATABASE_URL) that only reads and writes the data: it cannot create,
 * alter, drop or truncate anything, and it does not see `schema_migrations`.
 * Nothing here knows its name: it is the user of DATABASE_URL, read when the
 * migrations run. Where both addresses name the same user (a development
 * machine, the CI, a production that has not made the change yet), nothing is
 * granted and nothing is taken away.
 *
 * The rights are given by code, not by a migration, and again at every
 * deployment: a table created by a new migration receives them the first time
 * it is deployed, and nothing has to be remembered. The password of the
 * identity never goes through here: its owner creates the user in the
 * database host (docs/deployment.md).
 *
 * Nothing in this file prints a user name, an address or a password.
 */
import type { Client } from "pg";

/**
 * The only tables the application deletes from: the clean-up of the sign-in
 * tables (`src/server/auth/store.ts`). The synchronised tables are never
 * deleted from (soft deletion), and neither is the journal of changes: its
 * purge belongs to the identity of the migrations, not to the application.
 */
export const RUNTIME_DELETABLE_TABLES = [
  "auth_requests",
  "auth_challenges",
  "auth_sessions",
] as const;

/** The table where the migrations keep their record: not for the application. */
const MIGRATIONS_TABLE = "schema_migrations";

/** A refusal that can be printed as it is: it holds no value from the environment. */
export class RuntimeAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RuntimeAccessError";
  }
}

/** The user of a connection string, or `undefined` when it has none or is not an address. */
export function userOfUrl(url: string | undefined): string | undefined {
  if (url === undefined || url === "") return undefined;
  try {
    const user = decodeURIComponent(new URL(url).username);
    return user === "" ? undefined : user;
  } catch {
    return undefined;
  }
}

/**
 * The user of DATABASE_URL when it is not the user of the migrations, else
 * `undefined`. The migrations connect with DATABASE_URL_UNPOOLED, or with
 * DATABASE_URL when there is no other (see requireDirectDatabaseUrl).
 */
export function runtimeUserOf(
  env: Record<string, string | undefined>,
): string | undefined {
  const runtime = userOfUrl(env.DATABASE_URL);
  const direct = userOfUrl(
    env.DATABASE_URL_UNPOOLED ? env.DATABASE_URL_UNPOOLED : env.DATABASE_URL,
  );
  if (runtime === undefined || direct === undefined) return undefined;
  return runtime === direct ? undefined : runtime;
}

/**
 * Gives `role` what the application needs in `schema`, and nothing more, with
 * the connection of the migrations. Idempotent: what is not listed here is
 * taken away, so a right that is removed from the code is removed from the
 * database at the next deployment.
 *
 * Refuses (and changes nothing) when `role` does not exist, or when it is a
 * superuser or owns the schema or something in it: reducing those rights
 * would lock the application out, and would not reduce anything.
 */
export async function grantRuntimeAccess(
  client: Client,
  { schema, role }: { schema: string; role: string },
): Promise<void> {
  const { rows } = await client.query<{
    super: boolean;
    owns: boolean;
  }>(
    `select r.rolsuper as super,
            exists (select 1 from pg_class c
                    where c.relnamespace = to_regnamespace($2)
                      and c.relowner = r.oid)
            or exists (select 1 from pg_namespace n
                       where n.nspname = $2 and n.nspowner = r.oid) as owns
       from pg_roles r where r.rolname = $1`,
    [role, schema],
  );
  const found = rows[0];
  if (found === undefined) {
    throw new RuntimeAccessError(
      "The database user of DATABASE_URL does not exist: create it first (docs/deployment.md, étape 12). The previous version stays online.",
    );
  }
  if (found.super || found.owns) {
    throw new RuntimeAccessError(
      "The database user of DATABASE_URL is a superuser or owns the schema: its rights cannot be reduced. Use a user that owns nothing (docs/deployment.md, étape 12).",
    );
  }

  const s = client.escapeIdentifier(schema);
  const r = client.escapeIdentifier(role);
  const { rows: tables } = await client.query<{ name: string }>(
    `select c.relname as name from pg_class c
      where c.relnamespace = to_regnamespace($1) and c.relkind in ('r', 'p')`,
    [schema],
  );
  const names = new Set(tables.map((table) => table.name));
  const deletable = RUNTIME_DELETABLE_TABLES.filter((name) => names.has(name));

  await client.query("begin");
  try {
    await client.query(`grant usage on schema ${s} to ${r}`);
    // `create` on a schema may also come from PUBLIC (the `public` schema of
    // Postgres before 15 grants it to everyone): it is taken away from both.
    await client.query(`revoke create on schema ${s} from ${r}`);
    await client.query(`revoke create on schema ${s} from public`);
    await client.query(`revoke all on all tables in schema ${s} from ${r}`);
    await client.query(
      `grant select, insert, update on all tables in schema ${s} to ${r}`,
    );
    if (deletable.length > 0) {
      const list = deletable
        .map((name) => `${s}.${client.escapeIdentifier(name)}`)
        .join(", ");
      await client.query(`grant delete on ${list} to ${r}`);
    }
    if (names.has(MIGRATIONS_TABLE)) {
      await client.query(
        `revoke all on ${s}.${client.escapeIdentifier(MIGRATIONS_TABLE)} from ${r}`,
      );
    }
    await client.query(`revoke all on all sequences in schema ${s} from ${r}`);
    await client.query(`grant usage on all sequences in schema ${s} to ${r}`);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

/** What a connection can do in its current schema, as the database reports it. */
export interface RuntimeAccessReport {
  superuser: boolean;
  usage: boolean;
  canCreate: boolean;
  /**
   * Whether the user can read or write every table through a built-in role
   * (`pg_read_all_data`, `pg_write_all_data`), which would make the grants of
   * `grantRuntimeAccess` pointless. Neon gives such rights to the roles made
   * in its console.
   */
  broad: boolean;
  /** Tables the connection owns. */
  owned: string[];
  /** Rights that the application needs and does not have, `table: right`. */
  missing: string[];
  /** Rights that the application should not have, `table: right`. */
  excess: string[];
}

/**
 * Reads, with the functions of rights of Postgres and nothing else, what the
 * current user of `client` can do in the current schema. Writes nothing and
 * tries nothing: a plain read, valid behind a transaction pooler (no `set`).
 */
export async function readRuntimeAccess(
  client: Client,
): Promise<RuntimeAccessReport> {
  const { rows } = await client.query<{
    super: boolean;
    usage: boolean;
    can_create: boolean;
    broad: boolean;
  }>(
    `select (select rolsuper from pg_roles where rolname = current_user) as super,
            has_schema_privilege(current_user, current_schema(), 'USAGE') as usage,
            has_schema_privilege(current_user, current_schema(), 'CREATE') as can_create,
            (pg_has_role(current_user, 'pg_read_all_data', 'usage')
             or pg_has_role(current_user, 'pg_write_all_data', 'usage')) as broad`,
  );
  const head = rows[0]!;
  const { rows: tables } = await client.query<{
    name: string;
    owner: boolean;
    s: boolean;
    i: boolean;
    u: boolean;
    d: boolean;
    t: boolean;
  }>(
    `select c.relname as name,
            pg_get_userbyid(c.relowner) = current_user as owner,
            has_table_privilege(current_user, c.oid, 'SELECT') as s,
            has_table_privilege(current_user, c.oid, 'INSERT') as i,
            has_table_privilege(current_user, c.oid, 'UPDATE') as u,
            has_table_privilege(current_user, c.oid, 'DELETE') as d,
            has_table_privilege(current_user, c.oid, 'TRUNCATE') as t
       from pg_class c
      where c.relnamespace = to_regnamespace(current_schema())
        and c.relkind in ('r', 'p')
      order by c.relname`,
  );
  const { rows: sequences } = await client.query<{
    name: string;
    usage: boolean;
  }>(
    `select c.relname as name,
            has_sequence_privilege(current_user, c.oid, 'USAGE') as usage
       from pg_class c
      where c.relnamespace = to_regnamespace(current_schema())
        and c.relkind = 'S'`,
  );
  const deletable = new Set<string>(RUNTIME_DELETABLE_TABLES);
  const missing: string[] = [];
  for (const sequence of sequences) {
    if (!sequence.usage) missing.push(`${sequence.name}: USAGE`);
  }
  const excess: string[] = [];
  const owned: string[] = [];
  for (const table of tables) {
    if (table.owner) owned.push(table.name);
    if (table.name === MIGRATIONS_TABLE) {
      for (const [right, has] of [
        ["SELECT", table.s],
        ["INSERT", table.i],
        ["UPDATE", table.u],
        ["DELETE", table.d],
        ["TRUNCATE", table.t],
      ] as const) {
        if (has) excess.push(`${table.name}: ${right}`);
      }
      continue;
    }
    for (const [right, has] of [
      ["SELECT", table.s],
      ["INSERT", table.i],
      ["UPDATE", table.u],
    ] as const) {
      if (!has) missing.push(`${table.name}: ${right}`);
    }
    if (deletable.has(table.name) && !table.d) {
      missing.push(`${table.name}: DELETE`);
    }
    if (!deletable.has(table.name) && table.d) {
      excess.push(`${table.name}: DELETE`);
    }
    if (table.t) excess.push(`${table.name}: TRUNCATE`);
  }
  return {
    superuser: head.super,
    usage: head.usage,
    canCreate: head.can_create,
    broad: head.broad,
    owned,
    missing,
    excess,
  };
}

/** What `pnpm db:check-runtime` says: warnings, or the one line that says all is as intended. */
export function describeRuntimeAccess(report: RuntimeAccessReport): string[] {
  const warnings: string[] = [];
  if (report.superuser) {
    warnings.push(
      "The application connects as a superuser: it can do anything in the database.",
    );
  }
  if (report.broad) {
    warnings.push(
      "The application's database user can read and write every table through a built-in role (pg_read_all_data or pg_write_all_data): the grants mean nothing. Create the user with SQL, not in the console of the host.",
    );
  }
  if (report.owned.length > 0) {
    warnings.push(
      `The application connects as the owner of ${report.owned.length} table(s) (${report.owned.join(", ")}): an owner can alter and drop them.`,
    );
  }
  if (report.canCreate) {
    warnings.push(
      "The application can create objects in the schema: it can change the schema.",
    );
  }
  if (!report.usage) {
    warnings.push("The application cannot use the schema: it cannot work.");
  }
  if (report.missing.length > 0) {
    warnings.push(
      `The application lacks rights it needs: ${report.missing.join(", ")}.`,
    );
  }
  if (report.excess.length > 0) {
    warnings.push(
      `The application has rights it does not need: ${report.excess.join(", ")}.`,
    );
  }
  if (warnings.length > 0) return warnings;
  return [
    "The application's database user can read and write the data, delete only the sign-in records, and cannot change the schema.",
  ];
}

/** Whether `describeRuntimeAccess` found nothing to say. */
export function runtimeAccessIsReduced(report: RuntimeAccessReport): boolean {
  return (
    !report.superuser &&
    report.owned.length === 0 &&
    !report.canCreate &&
    !report.broad &&
    report.usage &&
    report.missing.length === 0 &&
    report.excess.length === 0
  );
}
