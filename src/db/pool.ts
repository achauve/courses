import { Pool } from "pg";

import { requireDatabaseUrl } from "./connection";

// Kept on `globalThis` so that the development server, which reloads modules,
// does not open a new pool at every change.
const holder = globalThis as { coursesDbPool?: Pool };

/** Connection pool of the application server, created on first use. */
export function getPool(): Pool {
  holder.coursesDbPool ??= new Pool({
    connectionString: requireDatabaseUrl(),
    max: 5,
  });
  return holder.coursesDbPool;
}
