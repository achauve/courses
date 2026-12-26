/**
 * `pnpm db:import-menus <file> [--dry-run]`: imports past menus into the
 * database (see src/db/import-menus.ts). With --dry-run, gives the same report
 * and writes nothing. One transaction from start to end: like the migrations,
 * it uses the direct connection (DATABASE_URL_UNPOOLED when the host gives
 * one, else DATABASE_URL).
 */
import { readFile } from "node:fs/promises";

import { connect, requireDirectDatabaseUrl } from "../connection";
import { importMenus, InvalidMenusFileError } from "../import-menus";
import {
  formatImportFailure,
  formatUnreadableFile,
} from "../import-menus-failure";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const files = args.filter((arg) => arg !== "--dry-run");
  if (files.length !== 1 || files[0]!.startsWith("-")) {
    console.error("Usage: pnpm db:import-menus <file.json> [--dry-run]");
    process.exitCode = 2;
    return;
  }
  let input: unknown;
  try {
    input = JSON.parse(await readFile(files[0]!, "utf8"));
  } catch (error) {
    console.error(formatUnreadableFile(files[0]!, error));
    process.exitCode = 1;
    return;
  }

  const client = await connect(requireDirectDatabaseUrl());
  try {
    const report = await importMenus(client, input, { dryRun });
    console.log(dryRun ? "Dry run: nothing written." : "Import done.");
    console.log(`Meals in the file: ${report.meals}`);
    console.log(`Dishes created for a meal: ${report.dishesCreated}`);
    console.log(
      `Dishes created from the list, without meal: ${report.listedDishesCreated}`,
    );
    console.log(`Dishes reused: ${report.dishesReused}`);
    console.log(`Dishes of meals inserted: ${report.mealDishesInserted}`);
    console.log(`Free texts inserted: ${report.mealNotesInserted}`);
    console.log(`Entries already there: ${report.entriesAlreadyThere}`);
    console.log(
      `Meals left as they are (written in the app): ${report.skippedMeals.length}`,
    );
    for (const { date, slot } of report.skippedMeals) {
      console.log(`  ${date} ${slot}`);
    }
    console.log(`Category links inserted: ${report.categoryLinksInserted}`);
    console.log(
      `Category links already there: ${report.categoryLinksAlreadyThere}`,
    );
    const names = (title: string, list: string[]) => {
      console.log(`${title}: ${list.length}`);
      for (const name of list) console.log(`  ${name}`);
    };
    names(
      "Dishes of the list left as they are (classified in the app)",
      report.classifiedDishes,
    );
    names(
      "Dishes of the list deleted in the app (not recreated, not classified)",
      report.deletedDishes,
    );
    names(
      "Categories deleted in the app (no link written)",
      report.deletedCategories,
    );
  } catch (error) {
    if (error instanceof InvalidMenusFileError) {
      console.error(`${error.message}\nNothing was written.`);
      process.exitCode = 1;
      return;
    }
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(formatImportFailure(error));
  process.exitCode = 1;
});
