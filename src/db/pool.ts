import { Pool } from "pg";

import { logFailure } from "@/server/observability/api-log";

import { requireDatabaseUrl, withStrictSsl } from "./connection";
import { tracePool } from "./traced-pool";

// Kept on `globalThis` so that the development server, which reloads modules,
// does not open a new pool at every change.
const holder = globalThis as { coursesDbPool?: Pool };

/**
 * Connection pool of the application server, created on first use.
 *
 * In production, DATABASE_URL is the pooled endpoint of the host (PgBouncer in
 * transaction mode on Neon). That is why every request here works on one
 * connection taken from the pool, and keeps its transaction (and the
 * transaction-level advisory lock of a push) on that connection from `begin`
 * to `commit`. Nothing may rely on session state: no `set`, no named
 * statement, no session-level lock.
 */
export function getPool(): Pool {
  if (holder.coursesDbPool === undefined) {
    const pool = new Pool({
      connectionString: withStrictSsl(requireDatabaseUrl()),
      max: 5,
      // A serverless instance is frozen between requests: idle connections are
      // given back early, and a database that does not answer (a Neon compute
      // waking up takes a second or two) makes the request fail instead of
      // hanging.
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 15_000,
    });
    // The database or the pooler closes idle connections (scale to zero,
    // restart). Without a listener, that error would stop the whole process.
    pool.on("error", (error) => {
      logFailure("Database: an idle connection failed", error);
    });
    holder.coursesDbPool = tracePool(pool);
  }
  return holder.coursesDbPool;
}
