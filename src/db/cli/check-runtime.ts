/**
 * `pnpm db:check-runtime`: says, in the log of the build, whether the database
 * user of the application (DATABASE_URL) has the reduced rights it should have
 * (ticket #252). Run by the build command after the migrations.
 *
 * It only reads, with the functions of rights of Postgres: no attempt to
 * write to the schema. It prints no address, host name or user name.
 *
 * What it finds is a warning, with one exception: when the application's
 * database user is not the one of the migrations (the setup of ticket #252 is
 * in place), a user that cannot connect, cannot use the schema or lacks a right
 * the application needs fails the build. The version already online stays,
 * instead of being replaced by one that cannot reach its data.
 */
import { connect, requireDatabaseUrl } from "../connection";
import {
  describeRuntimeAccess,
  readRuntimeAccess,
  runtimeAccessIsReduced,
  runtimeUserOf,
} from "../runtime-access";

const ATTEMPTS = 3;
const PAUSE_MS = 3_000;

async function openWithRetries(url: string) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await connect(url);
    } catch (error) {
      if (attempt === ATTEMPTS) throw error;
      // A database that scales to zero takes a moment to wake up.
      await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    }
  }
}

async function main(): Promise<void> {
  let url: string;
  try {
    url = requireDatabaseUrl();
  } catch {
    console.warn("Warning: DATABASE_URL is not set: the rights were not read.");
    return;
  }
  // Failing is for the setup of ticket #252 only: with a single user, nothing
  // was granted, and nothing here may stop a deployment.
  const enforced = runtimeUserOf(process.env) !== undefined;
  const fail = (message: string): void => {
    if (enforced) {
      console.error(`${message} The previous version stays online.`);
      process.exitCode = 1;
    } else {
      console.warn(`Warning: ${message}`);
    }
  };

  let client;
  try {
    client = await openWithRetries(url);
  } catch {
    fail(
      "The application's database user (DATABASE_URL) cannot connect: check its address and password.",
    );
    return;
  }
  try {
    const report = await readRuntimeAccess(client);
    if (runtimeAccessIsReduced(report)) {
      for (const line of describeRuntimeAccess(report)) console.log(line);
      return;
    }
    const broken = !report.usage || report.missing.length > 0;
    for (const line of describeRuntimeAccess(report)) {
      if (broken) fail(line);
      else console.warn(`Warning: ${line}`);
    }
  } catch {
    console.warn(
      "Warning: the rights of the application's database user could not be read.",
    );
  } finally {
    await client.end().catch(() => undefined);
  }
}

main().catch(() => {
  console.warn(
    "Warning: the rights of the application's database user could not be read.",
  );
});
