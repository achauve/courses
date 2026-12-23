/** What the order of addition of a meal is read from. */
interface MealRow {
  id: string;
  createdAt: string | null;
  createdVersion?: number | null;
}

/**
 * Order of addition of the rows of a meal: those known to the server by the
 * time of their creation, then, in one push, by its order (`createdVersion`,
 * dishes only: a free text comes first); then those created on this device,
 * in the order of the queue (`pending`: place of the first pending mutation
 * of each row).
 */
export function compareMealRows(pending: ReadonlyMap<string, number>) {
  return (a: MealRow, b: MealRow): number =>
    (a.createdAt ?? "9999").localeCompare(b.createdAt ?? "9999") ||
    (a.createdVersion ?? 0) - (b.createdVersion ?? 0) ||
    (pending.get(a.id) ?? 0) - (pending.get(b.id) ?? 0);
}
