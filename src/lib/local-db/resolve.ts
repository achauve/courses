/**
 * Sorting a conflict out (ADR 0001, § 6.2; design: « Conflits à trier »).
 * Every choice is an ordinary write, queued and synced like any other:
 * deleting a row, carrying values over to another, or removing a mention.
 * Nothing here flags a row: only the server does that.
 */
import { normalizeLabel } from "@/lib/model/labels";
import { conflictPolicy, TABLES, type TableName } from "@/lib/model/tables";
import type { Rows } from "@/lib/model/schema";
import type { CivilDate } from "@/lib/model/dates";

import { upcomingMealsOf } from "./bulk";
import type { LocalDb } from "./db";
import { write, type Changes, type WriteContext } from "./write";

/**
 * - `keepCurrent`: the copy is deleted, the row in place stays as it is.
 * - `keepOther`: the values of the copy go to the row in place (which keeps
 *   its ingredients, categories and meals), then the copy is deleted.
 * - `keepBoth`: the copy loses its mention and becomes a row like the others.
 * - `keep`: the row flagged stays, without its mention (a row kept against a
 *   deletion, or a copy whose original was deleted since).
 * - `remove`: the row flagged is deleted, as its own screen would delete it.
 */
export type ResolutionChoice =
  "keepCurrent" | "keepOther" | "keepBoth" | "keep" | "remove";

type AnyRow = Rows[TableName];

/** The row that carries the mention, and for a copy the row it copies. */
export interface ConflictRows {
  table: TableName;
  row: AnyRow;
  original: AnyRow | null;
}

/** A row without a conflict mention: what a write may put back, never set. */
export const NO_MENTION = {
  conflictOf: null,
  conflictKind: null,
  conflictBy: null,
  conflictAt: null,
} as const;

/**
 * Rows whose identifier is derived from what they link (a dish and a
 * category, a dish and a meal, an ingredient and a meal, a dish of a meal in
 * the shopping list), and the note of a meal, which has only one (ticket
 * #179): a copy of one can never become a row of its own.
 */
function hasDerivedId(table: TableName, row: AnyRow): boolean {
  if (
    table === "dishCategories" ||
    table === "mealDishes" ||
    table === "mealRemarks" ||
    table === "shoppingDishes"
  ) {
    return true;
  }
  return (
    table === "shoppingItems" &&
    (row as Rows["shoppingItems"]).kind === "planned"
  );
}

/**
 * Two versions of a regular item under one name (another store): kept both,
 * they would be the two articles of the same name the screen refuses
 * (ticket #164).
 */
function sameRegularItem(table: TableName, row: AnyRow, original: AnyRow) {
  return (
    table === "regularItems" &&
    normalizeLabel((row as Rows["regularItems"]).label) ===
      normalizeLabel((original as Rows["regularItems"]).label)
  );
}

/** What can be chosen for a conflict, in the order the screen shows them. */
export function resolutionChoices({
  table,
  row,
  original,
}: ConflictRows): ResolutionChoice[] {
  if (row.conflictKind === "delete") return ["keep", "remove"];
  if (original !== null && original.deletedAt === null) {
    return hasDerivedId(table, row) || sameRegularItem(table, row, original)
      ? ["keepCurrent", "keepOther"]
      : ["keepCurrent", "keepOther", "keepBoth"];
  }
  // The row in place was deleted since: the copy is all that is left. A copy
  // with a derived identifier is kept by bringing the original back.
  if (hasDerivedId(table, row) && original === null) return ["remove"];
  return ["keep", "remove"];
}

/**
 * The values of a copy that differ from its original: what keeping the
 * version set aside carries over. The last-gesture columns (a checked box)
 * never went to a copy, and are left alone.
 */
export function carriedValues(
  table: TableName,
  copy: AnyRow,
  original: AnyRow,
): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const column of Object.keys(TABLES[table].columns)) {
    if (conflictPolicy(table, column) !== "duplicate") continue;
    const wanted = (copy as Record<string, unknown>)[column];
    if (!Object.is(wanted, (original as Record<string, unknown>)[column])) {
      values[column] = wanted;
    }
  }
  return values;
}

async function removeRow(
  tx: WriteContext,
  table: TableName,
  id: string,
  today: CivilDate,
): Promise<void> {
  await tx.remove(table, id);
  // As the screen of the dishes deletes one: it leaves the meals to come.
  if (table === "dishes") {
    // Merged into another one (ticket #275), it shows in none any more: its
    // meals go to that dish, and stay.
    for (const mealDish of await upcomingMealsOf(tx, id, today)) {
      await tx.remove("mealDishes", mealDish.id);
    }
  }
}

export interface ResolveOptions {
  today: CivilDate;
  now?: () => Date;
}

/**
 * Applies a choice to the conflict carried by `rowId`. The rows are read
 * again inside the write: if the conflict was sorted meanwhile (on another
 * device, in another tab) or the choice no longer applies, nothing is
 * written and the answer is false.
 */
export function resolveConflict(
  db: LocalDb,
  { table, rowId }: { table: TableName; rowId: string },
  choice: ResolutionChoice,
  { today, now }: ResolveOptions,
): Promise<boolean> {
  return write(
    db,
    async (tx) => {
      const row = await tx.get(table, rowId);
      if (row === undefined || row.deletedAt !== null) return false;
      if (row.conflictKind === null) return false;
      const original =
        row.conflictKind === "edit" && row.conflictOf !== null
          ? ((await tx.get(table, row.conflictOf)) ?? null)
          : null;
      if (!resolutionChoices({ table, row, original }).includes(choice)) {
        return false;
      }

      switch (choice) {
        case "keepCurrent":
          await tx.remove(table, row.id);
          break;
        case "keepOther":
          await tx.update(
            table,
            original!.id,
            carriedValues(table, row, original!) as Changes<TableName>,
          );
          await tx.remove(table, row.id);
          break;
        case "keepBoth":
          await tx.update(table, row.id, NO_MENTION);
          break;
        case "keep":
          if (row.conflictKind === "edit" && hasDerivedId(table, row)) {
            // Its original comes back with the values of the copy.
            await tx.update(table, original!.id, {
              ...carriedValues(table, row, original!),
              deletedAt: null,
            } as Changes<TableName>);
            await tx.remove(table, row.id);
          } else {
            await tx.update(table, row.id, NO_MENTION);
            // Kept, whatever it was deleted for: nothing replaces it.
            if (table === "dishes") {
              await tx.update("dishes", row.id, { mergedInto: null });
            }
          }
          break;
        case "remove":
          await removeRow(tx, table, row.id, today);
          break;
      }
      return true;
    },
    { now },
  );
}
