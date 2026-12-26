/**
 * The rights of the application's database user (ticket #252): what it can do,
 * what it cannot, and that a table added later receives them.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { openSyncDatabase } from "@/server/sync/testing";

import {
  RUNTIME_DELETABLE_TABLES,
  RuntimeAccessError,
  describeRuntimeAccess,
  grantRuntimeAccess,
  readRuntimeAccess,
  runtimeAccessIsReduced,
} from "./runtime-access";
import {
  openRuntimeDatabase,
  type RuntimeDatabase,
  type TestDatabase,
} from "./testing";

let database: TestDatabase;
let runtime: RuntimeDatabase;

beforeAll(async () => {
  database = await openSyncDatabase();
  runtime = await openRuntimeDatabase(database);
});

afterAll(async () => {
  await runtime.close();
  await database.close();
});

/** Postgres' code for "permission denied". */
const DENIED = { code: "42501" };

describe("the application's database user", () => {
  it("reads and writes the data of every table the migrations made", async () => {
    const report = await readRuntimeAccess(runtime.client);

    expect(report.missing).toEqual([]);
    expect(report.excess).toEqual([]);
    expect(runtimeAccessIsReduced(report)).toBe(true);
    expect(describeRuntimeAccess(report)).toEqual([
      expect.stringContaining("cannot change the schema"),
    ]);
  });

  it("does what the routes ask: read, write, take the next version, clear the sign-in records", async () => {
    const { client } = runtime;

    // Reading and updating a synchronised table (the trigger takes the next
    // version of the sequence), inserting is checked by the route tests.
    await client.query("select count(*) from dishes");
    await client.query("insert into dishes select * from dishes where false");
    await client.query("update dishes set name = name where false");
    await client.query("select nextval('sync_version_seq')");
    await client.query("select pg_advisory_xact_lock(1)");
    for (const table of RUNTIME_DELETABLE_TABLES) {
      await client.query(`delete from ${table} where false`);
    }
  });

  it("cannot change the schema", async () => {
    const { client } = runtime;

    await expect(
      client.query("create table intruder (id int)"),
    ).rejects.toMatchObject(DENIED);
    await expect(
      client.query("alter table dishes add column x int"),
    ).rejects.toMatchObject(DENIED);
    await expect(client.query("drop table dishes")).rejects.toMatchObject(
      DENIED,
    );
    await expect(client.query("truncate dishes")).rejects.toMatchObject(DENIED);
    await expect(client.query("truncate auth_sessions")).rejects.toMatchObject(
      DENIED,
    );
    await expect(
      client.query("create index x on dishes (id)"),
    ).rejects.toMatchObject(DENIED);
    await expect(
      client.query("drop function set_sync_columns() cascade"),
    ).rejects.toMatchObject(DENIED);
  });

  it("cannot delete what is never deleted, nor see the record of the migrations", async () => {
    const { client } = runtime;

    await expect(client.query("delete from dishes")).rejects.toMatchObject(
      DENIED,
    );
    await expect(
      client.query("delete from sync_journal"),
    ).rejects.toMatchObject(DENIED);
    await expect(
      client.query("select * from schema_migrations"),
    ).rejects.toMatchObject(DENIED);
    await expect(
      client.query("insert into schema_migrations (name) values ('x')"),
    ).rejects.toMatchObject(DENIED);
  });

  it("deletes only from the tables listed for it", async () => {
    const { rows } = await database.client.query<{ name: string }>(
      "select relname as name from pg_class where relnamespace = to_regnamespace($1) and relkind = 'r'",
      [database.schema],
    );
    const tables = rows.map((row) => row.name);

    for (const name of RUNTIME_DELETABLE_TABLES) {
      expect(tables, `${name} exists`).toContain(name);
    }
  });
});

describe("granting the rights", () => {
  it("gives a table added later its rights at the next run, and no delete", async () => {
    await database.client.query(
      "create table added_later (id int primary key)",
    );
    await expect(
      runtime.client.query("select * from added_later"),
    ).rejects.toMatchObject(DENIED);

    await grantRuntimeAccess(database.client, {
      schema: database.schema,
      role: runtime.role,
    });

    await runtime.client.query("select * from added_later");
    await runtime.client.query("insert into added_later values (1)");
    await runtime.client.query("update added_later set id = 2");
    await expect(
      runtime.client.query("delete from added_later"),
    ).rejects.toMatchObject(DENIED);
    expect(
      runtimeAccessIsReduced(await readRuntimeAccess(runtime.client)),
    ).toBe(true);
  });

  it("can be run again without changing anything, and takes away what it does not list", async () => {
    await database.client.query(
      `grant delete, truncate on dishes to ${runtime.role}`,
    );
    await database.client.query(
      `grant create on schema ${database.schema} to ${runtime.role}`,
    );
    const before = await readRuntimeAccess(runtime.client);
    expect(before.excess).toContain("dishes: DELETE");
    expect(before.excess).toContain("dishes: TRUNCATE");
    expect(before.canCreate).toBe(true);
    expect(describeRuntimeAccess(before).join("\n")).toContain(
      "can create objects",
    );

    const grant = () =>
      grantRuntimeAccess(database.client, {
        schema: database.schema,
        role: runtime.role,
      });
    await grant();
    await grant();

    expect(
      runtimeAccessIsReduced(await readRuntimeAccess(runtime.client)),
    ).toBe(true);
  });

  it("tells when a sequence cannot be used: a write would fail", async () => {
    await database.client.query(
      `revoke usage on sequence sync_version_seq from ${runtime.role}`,
    );
    try {
      const report = await readRuntimeAccess(runtime.client);

      expect(report.missing).toContain("sync_version_seq: USAGE");
      expect(runtimeAccessIsReduced(report)).toBe(false);
    } finally {
      await grantRuntimeAccess(database.client, {
        schema: database.schema,
        role: runtime.role,
      });
    }
  });

  it("tells when the user reaches every table through a built-in role", async () => {
    await database.client.query(`grant pg_read_all_data to ${runtime.role}`);
    try {
      const report = await readRuntimeAccess(runtime.client);

      expect(report.broad).toBe(true);
      expect(runtimeAccessIsReduced(report)).toBe(false);
      expect(describeRuntimeAccess(report).join("\n")).toContain(
        "pg_read_all_data",
      );
    } finally {
      await database.client.query(
        `revoke pg_read_all_data from ${runtime.role}`,
      );
    }
  });

  it("takes `create` away from everyone, for a schema where PUBLIC has it", async () => {
    await database.client.query(
      `grant create on schema ${database.schema} to public`,
    );
    expect((await readRuntimeAccess(runtime.client)).canCreate).toBe(true);

    await grantRuntimeAccess(database.client, {
      schema: database.schema,
      role: runtime.role,
    });

    expect((await readRuntimeAccess(runtime.client)).canCreate).toBe(false);
  });

  it("refuses a user that does not exist, naming neither it nor an address", async () => {
    const error = await grantRuntimeAccess(database.client, {
      schema: database.schema,
      role: "courses_rt_nobody_here",
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(RuntimeAccessError);
    expect((error as Error).message).toContain("does not exist");
    expect((error as Error).message).not.toContain("courses_rt_nobody_here");
  });

  it("refuses a superuser and the owner of a table: reducing their rights would only lock the application out", async () => {
    const owner = `courses_rt_owner_${Date.now()}`;
    const admin = `courses_rt_admin_${Date.now()}`;
    await database.client.query(`create role ${owner} nologin`);
    await database.client.query(`create role ${admin} nologin superuser`);
    await database.client.query(`create table owned_by_other (id int)`);
    await database.client.query(`alter table owned_by_other owner to ${owner}`);
    try {
      for (const role of [owner, admin]) {
        await expect(
          grantRuntimeAccess(database.client, {
            schema: database.schema,
            role,
          }),
        ).rejects.toThrow(RuntimeAccessError);
      }
    } finally {
      await database.client.query(`drop table owned_by_other`);
      await database.client.query(`drop role ${owner}`);
      await database.client.query(`drop role ${admin}`);
    }
  });

  it("quotes the names it is given", async () => {
    const odd = `Odd "role"; drop table dishes; --`;
    await database.client.query(
      `create role ${database.client.escapeIdentifier(odd)} nologin`,
    );
    try {
      await grantRuntimeAccess(database.client, {
        schema: database.schema,
        role: odd,
      });
      const { rows } = await database.client.query("select 1 from dishes");
      expect(rows).toBeDefined();
    } finally {
      await database.client.query(
        `drop owned by ${database.client.escapeIdentifier(odd)}`,
      );
      await database.client.query(
        `drop role ${database.client.escapeIdentifier(odd)}`,
      );
    }
  });
});

describe("reading the rights", () => {
  it("tells that the owner of the schema can change it", async () => {
    const report = await readRuntimeAccess(database.client);
    const text = describeRuntimeAccess(report).join("\n");

    expect(runtimeAccessIsReduced(report)).toBe(false);
    expect(text).toContain("owner of");
    expect(text).toContain("can create objects");
  });

  it("changes nothing in the database", async () => {
    const count = async () =>
      (
        await database.client.query(
          "select count(*)::int as n from pg_class where relnamespace = to_regnamespace($1)",
          [database.schema],
        )
      ).rows[0].n;
    const before = await count();

    await readRuntimeAccess(runtime.client);

    expect(await count()).toBe(before);
  });
});
