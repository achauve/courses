/**
 * `pnpm db:migrate`: applies the pending migrations. They need a direct
 * connection (DATABASE_URL_UNPOOLED when the host gives one, else
 * DATABASE_URL): see requireDirectDatabaseUrl.
 */
import { connect, requireDirectDatabaseUrl } from "../connection";
import { migrate } from "../migrate";
import { formatMigrationFailure } from "../migration-failure";

async function main(): Promise<void> {
  const client = await connect(requireDirectDatabaseUrl());
  try {
    const applied = await migrate(client);
    console.log(
      applied.length === 0
        ? "Database is up to date."
        : `Applied ${applied.length} migration(s):\n${applied.map((name) => `  ${name}`).join("\n")}`,
    );
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(formatMigrationFailure(error));
  process.exitCode = 1;
});
