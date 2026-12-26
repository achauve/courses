/**
 * `pnpm db:migrate`: applies the pending migrations. They need a direct
 * connection (DATABASE_URL_UNPOOLED when the host gives one, else
 * DATABASE_URL): see requireDirectDatabaseUrl.
 */
import { connect, requireDirectDatabaseUrl } from "../connection";
import { migrate } from "../migrate";
import { formatMigrationFailure } from "../migration-failure";
import {
  RuntimeAccessError,
  grantRuntimeAccess,
  runtimeUserOf,
} from "../runtime-access";

async function main(): Promise<void> {
  const client = await connect(requireDirectDatabaseUrl());
  try {
    const applied = await migrate(client);
    console.log(
      applied.length === 0
        ? "Database is up to date."
        : `Applied ${applied.length} migration(s):\n${applied.map((name) => `  ${name}`).join("\n")}`,
    );
    // The application may connect with another database user than the
    // migrations (ticket #252): it receives the rights of the tables that exist
    // now, new ones included. Nothing to do when both addresses name the same
    // user.
    const runtimeUser = runtimeUserOf(process.env);
    if (runtimeUser === undefined) {
      console.log(
        "The application and the migrations use the same database user: no rights to grant.",
      );
    } else {
      const { rows } = await client.query<{ schema: string }>(
        "select current_schema() as schema",
      );
      await grantRuntimeAccess(client, {
        schema: rows[0]!.schema,
        role: runtimeUser,
      });
      console.log("Rights of the application's database user: up to date.");
    }
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(
    error instanceof RuntimeAccessError
      ? error.message
      : formatMigrationFailure(error),
  );
  process.exitCode = 1;
});
