/** `pnpm db:migrate`: applies the pending migrations to DATABASE_URL. */
import { connect } from "../connection";
import { migrate } from "../migrate";

async function main(): Promise<void> {
  const client = await connect();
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
  console.error(error);
  process.exitCode = 1;
});
