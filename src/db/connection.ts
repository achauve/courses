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

/** A connection string refused before it is used. The message holds no value. */
export class DatabaseUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DatabaseUrlError";
  }
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

/**
 * Whether the database is on this machine, by its name or a socket: the host
 * that `pg` finds, which a `host` parameter gives before the address does, and
 * `PGHOST` when neither has one. A string that cannot be read is not.
 */
function isOnThisMachine(
  url: string,
  env: Record<string, string | undefined>,
): boolean {
  if (url.startsWith("/")) return true;
  try {
    // `user@/database`: no host, which only `pg` can read.
    const hostless = !URL.canParse(url) && url.includes("@/");
    const parsed = new URL(hostless ? url.replace("@/", "@none/") : url);
    const host =
      parsed.searchParams.getAll("host").at(-1) ||
      (hostless ? "" : decodeURIComponent(parsed.hostname)) ||
      env.PGHOST ||
      "localhost";
    return (
      host.startsWith("/") ||
      LOCAL_HOSTS.has(host.toLowerCase().replace(/^\[(.+)\]$/, "$1"))
    );
  } catch {
    return false;
  }
}

/**
 * Whether the connection is encrypted, with the certificate and the host name
 * checked, once the code has written the strict mode out (`withStrictSsl`):
 * the `sslmode=require` that Neon gives is.
 */
export function isStrictlyEncrypted(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const modes = new URL(withStrictSsl(url)).searchParams.getAll("sslmode");
  return modes.length > 0 && modes.every((mode) => mode === "verify-full");
}

/** What is said of a variable whose address is not `isStrictlyEncrypted`. */
export const notEncrypted = (name: string) =>
  `${name} does not ask for an encrypted and checked connection: it must hold sslmode=require (as Neon gives it) or sslmode=verify-full`;

/**
 * Connection string for work that needs one continuous session: the
 * migrations (they hold a session-level advisory lock) and the import of
 * menus. Behind a transaction pooler such as Neon's, that lock would not
 * survive from one statement to the next.
 *
 * The host gives it as `DATABASE_URL_UNPOOLED`; wherever there is no pooler
 * (a development machine, the CI), `DATABASE_URL` is the direct connection
 * already. A pooled URL is refused, and never echoed. So is one that is not
 * encrypted and checked, as the production check asks, but for a database on
 * this machine (ticket #325).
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
    throw new DatabaseUrlError(
      url === undefined
        ? "DATABASE_URL_UNPOOLED is not set and DATABASE_URL points at a pooled endpoint (host ending in -pooler). Migrations need the direct connection string."
        : "DATABASE_URL_UNPOOLED points at a pooled endpoint (host ending in -pooler). Migrations need the direct connection string.",
    );
  }
  if (!isStrictlyEncrypted(chosen) && !isOnThisMachine(chosen, env)) {
    throw new DatabaseUrlError(
      `${notEncrypted(url === undefined ? "DATABASE_URL" : "DATABASE_URL_UNPOOLED")}.`,
    );
  }
  return chosen;
}

/** The `sslmode` values that `pg` 8 reads as `verify-full` and warns about. */
const ALIASES_OF_VERIFY_FULL = new Set(["prefer", "require", "verify-ca"]);

/**
 * The connection string, with the strict mode written out (ticket #203): the
 * connection strings that Neon gives to Vercel end with `sslmode=require`,
 * which `pg` 8 treats as `verify-full` (encrypted, certificate and host name
 * checked) with a warning in the logs, and which `pg` 9 will treat less
 * strictly. The variables of the Neon integration cannot be edited in Vercel,
 * so the code says `verify-full` itself, wherever a connection is opened.
 * Nothing changes in how the connection behaves today.
 *
 * Only `sslmode=prefer`, `require` and `verify-ca` are rewritten, and only
 * their value: the rest of the string is returned as it came, character for
 * character (password, `channel_binding`, order of the parameters). Left
 * alone: no `sslmode` (a local database), `disable`, `verify-full`,
 * `no-verify`, and any string that asks for `uselibpqcompat=true`, where
 * `require` is meant as libpq reads it. A string that is not a connection
 * URL comes back unchanged. Nothing is thrown, logged or echoed: the string
 * holds a password.
 */
export function withStrictSsl(url: string): string {
  // A string that starts with "/" is a socket path and a database name, which
  // `pg` does not read as a URL.
  if (url.startsWith("/")) return url;
  const start = url.indexOf("?");
  if (start === -1) return url;
  const end = url.indexOf("#", start);
  const query = url.slice(start + 1, end === -1 ? undefined : end);
  const parameters = query.split("&");
  if (parameters.includes("uselibpqcompat=true")) return url;
  // `pg` reads the parameters percent-decoded, this function does not: a name
  // written with a `%` could be `uselibpqcompat` or `sslmode` in disguise, so
  // the string is left to `pg`, as it was.
  if (parameters.some((parameter) => parameter.split("=")[0]!.includes("%"))) {
    return url;
  }
  let changed = false;
  const strict = parameters.map((parameter) => {
    const equals = parameter.indexOf("=");
    if (equals === -1 || parameter.slice(0, equals) !== "sslmode") {
      return parameter;
    }
    if (!ALIASES_OF_VERIFY_FULL.has(parameter.slice(equals + 1))) {
      return parameter;
    }
    changed = true;
    return "sslmode=verify-full";
  });
  if (!changed) return url;
  return `${url.slice(0, start + 1)}${strict.join("&")}${end === -1 ? "" : url.slice(end)}`;
}

/** Opens a single connection to the database. The caller must `end()` it. */
export async function connect(url = requireDatabaseUrl()): Promise<Client> {
  const client = new Client({ connectionString: withStrictSsl(url) });
  await client.connect();
  return client;
}
