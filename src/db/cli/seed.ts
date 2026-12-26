/**
 * `pnpm db:seed`: writes the demo data to DATABASE_URL, for the week that
 * starts today. Safe to run again: existing rows are left untouched.
 */
import { toCivilDate } from "@/lib/model/dates";
import { buildDemoData } from "@/lib/model/demo-data";

import { connect } from "../connection";
import { formatSeedFailure } from "../failure";
import { seed } from "../seed";

async function main(): Promise<void> {
  const client = await connect();
  try {
    const inserted = await seed(client, buildDemoData(toCivilDate(new Date())));
    for (const [table, count] of Object.entries(inserted)) {
      console.log(`${table}: ${count} row(s) inserted`);
    }
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(formatSeedFailure(error));
  process.exitCode = 1;
});
