import { Client } from "pg";

/**
 * Connection string of the Postgres database, from the environment. There is
 * no default: pointing at the wrong database must never happen by accident.
 */
export function requireDatabaseUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  const url = env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "DATABASE_URL is not set. Example: postgres://postgres@localhost:5432/courses (see README.md).",
    );
  }
  return url;
}

/**
 * Whether a connection string points at a pooler (Neon's PgBouncer, whose
 * host name carries a `-pooler` suffix). Nothing but the host is read.
 */
export function isPooledUrl(url: string): boolean {
  try {
    return new URL(url).hostname.split(".")[0]!.endsWith("-pooler");
  } catch {
    return false;
  }
}

/**
 * Connection string for work that needs one continuous session: the
 * migrations (they hold a session-level advisory lock) and the import of
 * menus. Behind a transaction pooler such as Neon's, that lock would not
 * survive from one statement to the next.
 *
 * The host gives it as `DATABASE_URL_UNPOOLED`; wherever there is no pooler
 * (a development machine, the CI), `DATABASE_URL` is the direct connection
 * already. A pooled URL is refused, and never echoed.
 */
export function requireDirectDatabaseUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  const direct = env.DATABASE_URL_UNPOOLED;
  const url = direct !== undefined && direct !== "" ? direct : undefined;
  const chosen = url ?? env.DATABASE_URL;
  if (chosen === undefined || chosen === "") {
    // Same message as every other missing URL, and its example.
    return requireDatabaseUrl(env);
  }
  if (isPooledUrl(chosen)) {
    throw new Error(
      url === undefined
        ? "DATABASE_URL_UNPOOLED is not set and DATABASE_URL points at a pooled endpoint (host ending in -pooler). Migrations need the direct connection string."
        : "DATABASE_URL_UNPOOLED points at a pooled endpoint (host ending in -pooler). Migrations need the direct connection string.",
    );
  }
  return chosen;
}

/** Opens a single connection to the database. The caller must `end()` it. */
export async function connect(url = requireDatabaseUrl()): Promise<Client> {
  const client = new Client({ connectionString: url });
  await client.connect();
  return client;
}
