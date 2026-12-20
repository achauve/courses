import { Client } from "pg";

/**
 * Connection string of the Postgres database, from the environment. There is
 * no default: pointing at the wrong database must never happen by accident.
 */
export function requireDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "DATABASE_URL is not set. Example: postgres://postgres@localhost:5432/courses (see README.md).",
    );
  }
  return url;
}

/** Opens a single connection to the database. The caller must `end()` it. */
export async function connect(url = requireDatabaseUrl()): Promise<Client> {
  const client = new Client({ connectionString: url });
  await client.connect();
  return client;
}
