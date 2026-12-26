/**
 * `pnpm db:check-runtime`: says, in the log of the build, whether the database
 * user of the application (DATABASE_URL) has the reduced rights it should have
 * (ticket #252). Run by the build command after the migrations.
 *
 * It only reads, with the functions of rights of Postgres: no attempt to
 * write to the schema. It never fails the build: what it finds is a warning.
 * It prints no address, host name or user name.
 */
import { connect, requireDatabaseUrl } from "../connection";
import {
  describeRuntimeAccess,
  readRuntimeAccess,
  runtimeAccessIsReduced,
} from "../runtime-access";

async function main(): Promise<void> {
  let url: string;
  try {
    url = requireDatabaseUrl();
  } catch {
    console.warn("Warning: DATABASE_URL is not set: the rights were not read.");
    return;
  }
  let client;
  try {
    client = await connect(url);
  } catch {
    console.warn(
      "Warning: could not open a connection with DATABASE_URL to read the rights of the application's database user.",
    );
    return;
  }
  try {
    const report = await readRuntimeAccess(client);
    if (runtimeAccessIsReduced(report)) {
      for (const line of describeRuntimeAccess(report)) console.log(line);
    } else {
      for (const line of describeRuntimeAccess(report)) {
        console.warn(`Warning: ${line}`);
      }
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
