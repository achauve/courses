/**
 * What the build says about the database user of the application, and whether
 * it stops (ticket #252): the logic of `pnpm db:check-runtime`.
 *
 * Two kinds of finding, depending on the setup:
 * - the application's database user (DATABASE_URL) is the one of the
 *   migrations (DATABASE_URL_UNPOOLED, or DATABASE_URL alone): the reduced
 *   identity is not in place, nothing was granted, and nothing here may stop
 *   a deployment: everything is a warning;
 * - the two users differ: the owner has started the change. A deployment
 *   that cannot connect with DATABASE_URL, cannot use the schema, lacks a
 *   right it needs, or cannot find out any of this, would replace a working
 *   version by one that cannot reach its data: the build fails, and the
 *   version already online stays. A right that is too wide is a warning.
 *
 * Nothing printed holds an address, a host name or a user name.
 */
import type { Client } from "pg";

import { connect, requireDatabaseUrl } from "./connection";
import {
  describeRuntimeAccess,
  readRuntimeAccess,
  runtimeAccessIsReduced,
  runtimeUserOf,
  type RuntimeAccessReport,
} from "./runtime-access";

const ATTEMPTS = 3;
const PAUSE_MS = 3_000;

export interface RuntimeCheckDeps {
  env: Record<string, string | undefined>;
  open: (url: string) => Promise<Client>;
  read: (client: Client) => Promise<RuntimeAccessReport>;
  pause: (ms: number) => Promise<void>;
  log: (line: string) => void;
  warn: (line: string) => void;
  error: (line: string) => void;
}

export const defaultRuntimeCheckDeps: RuntimeCheckDeps = {
  env: process.env,
  open: (url) => connect(url),
  read: readRuntimeAccess,
  pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  log: (line) => console.log(line),
  warn: (line) => console.warn(line),
  error: (line) => console.error(line),
};

/** Runs the check; the exit code of the command (1 stops the build). */
export async function runRuntimeCheck(
  deps: RuntimeCheckDeps = defaultRuntimeCheckDeps,
): Promise<0 | 1> {
  const enforced = runtimeUserOf(deps.env) !== undefined;
  let code: 0 | 1 = 0;
  const fail = (message: string): void => {
    if (enforced) {
      deps.error(`${message} The previous version stays online.`);
      code = 1;
    } else {
      deps.warn(`Warning: ${message}`);
    }
  };

  let url: string;
  try {
    url = requireDatabaseUrl(deps.env);
  } catch {
    deps.warn("Warning: DATABASE_URL is not set: the rights were not read.");
    return 0;
  }

  let client: Client | undefined;
  try {
    for (let attempt = 1; client === undefined; attempt++) {
      try {
        client = await deps.open(url);
      } catch (error) {
        if (attempt === ATTEMPTS) throw error;
        // A database that scales to zero takes a moment to wake up.
        await deps.pause(PAUSE_MS);
      }
    }
  } catch {
    fail(
      "The application's database user (DATABASE_URL) cannot connect: check its address and password.",
    );
    return code;
  }

  try {
    const report = await deps.read(client);
    if (runtimeAccessIsReduced(report)) {
      for (const line of describeRuntimeAccess(report)) deps.log(line);
    } else {
      const broken = !report.usage || report.missing.length > 0;
      for (const line of describeRuntimeAccess(report)) {
        if (broken) fail(line);
        else deps.warn(`Warning: ${line}`);
      }
    }
  } catch {
    fail(
      "The rights of the application's database user could not be read: it is not known whether the application can work.",
    );
  } finally {
    await client.end().catch(() => undefined);
  }
  return code;
}
