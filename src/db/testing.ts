import { randomUUID } from "node:crypto";

import type { Client } from "pg";

import { connect } from "./connection";

export interface TestDatabase {
  client: Client;
  /** Drops the schema and closes the connection. */
  close: () => Promise<void>;
}

/**
 * Opens a connection that works in a brand-new, empty schema of the database
 * at DATABASE_URL, so that tests never touch development data.
 */
export async function openTestDatabase(): Promise<TestDatabase> {
  const client = await connect();
  const schema = `test_${randomUUID().replaceAll("-", "")}`;
  await client.query(`create schema ${schema}`);
  await client.query(`set search_path to ${schema}`);
  return {
    client,
    close: async () => {
      await client.query(`drop schema ${schema} cascade`);
      await client.end();
    },
  };
}
