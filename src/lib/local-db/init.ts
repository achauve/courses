/**
 * What the local database contains before the household writes anything.
 *
 * None of this goes through the queue of mutations: it is not a gesture of
 * the household but a starting state, the same as the one the server has
 * (migration 0002 for the categories, `pnpm db:seed` for the demo data).
 */
import { INITIAL_CATEGORIES } from "@/lib/model/initial-data";
import { toCivilDate } from "@/lib/model/dates";
import { newRowDefaults } from "@/lib/model/schema";

import type { LocalDb } from "./db";
import { readSignedOut } from "./meta";
import { seedLocalDb } from "./seed";

/**
 * Adds the initial categories that this device has never had. A category the
 * household renamed or deleted is left alone: deletion is logical, so its
 * row is still there.
 */
export async function addInitialCategories(db: LocalDb): Promise<void> {
  const ids = INITIAL_CATEGORIES.map((category) => category.id);
  const existing = await db.categories.bulkGet(ids);
  const missing = INITIAL_CATEGORIES.filter(
    (_, index) => existing[index] === undefined,
  );
  if (missing.length === 0) return;
  await db.categories.bulkAdd(
    missing.map(({ id, label, color, icon }) => ({
      ...newRowDefaults(),
      id,
      label,
      color,
      icon,
    })),
  );
}

/**
 * Makes the database add the initial categories when it opens, before any
 * other read or write. Call it once, before the database is first used.
 */
export function installInitialData(db: LocalDb): void {
  // Inside "ready", only the database handed to the callback may be used:
  // the regular one waits for the callback to finish.
  db.on("ready", (ready) => addInitialCategories(ready as LocalDb));
}

/**
 * Development only: fills an empty database with the demo data, with meals
 * starting today. Does nothing once the household has a dish, or once
 * the device is signed out.
 */
export async function loadDemoData(db: LocalDb): Promise<boolean> {
  const { buildDemoData } = await import("@/lib/model/demo-data");
  if ((await db.dishes.count()) > 0) return false;
  // A device signed out stays empty until the next sign-in.
  if ((await readSignedOut(db)) !== null) return false;
  await seedLocalDb(db, buildDemoData(toCivilDate(new Date())));
  return true;
}
