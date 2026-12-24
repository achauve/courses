import { useMemo, useState } from "react";

/**
 * The rows of a list with the ones being changed kept in it: deleted by the
 * other phone, or out of the filter once renamed there, they stay where they
 * were, and what is typed in them is not lost (ticket #190).
 *
 * `openIds`: the rows being changed. `current`: one of them as it is now,
 * when it may leave the list without being deleted.
 */
export function useKeptRows<Row>(
  rows: Row[],
  openIds: readonly string[],
  idOf: (row: Row) => string,
  current?: Row | null,
): Row[] {
  // The rows being changed, as the list showed them last.
  const [kept, setKept] = useState<
    ReadonlyMap<string, { row: Row; index: number }>
  >(() => new Map());
  const next = new Map(
    [...new Set(openIds)].flatMap((id) => {
      const index = rows.findIndex((row) => idOf(row) === id);
      const last = kept.get(id);
      if (index === -1) return last ? [[id, last] as const] : [];
      const row = rows[index]!;
      const same = last?.row === row && last.index === index;
      return [[id, same ? last : { row, index }] as const];
    }),
  );
  if (
    next.size !== kept.size ||
    [...next].some(([id, entry]) => kept.get(id) !== entry)
  ) {
    setKept(next);
  }

  return useMemo(() => {
    const ids = new Set(rows.map(idOf));
    const missing = [...kept].filter(([id]) => !ids.has(id));
    if (missing.length === 0) return rows;
    const all = [...rows];
    missing.sort(([, a], [, b]) => a.index - b.index);
    for (const [id, { row, index }] of missing) {
      all.splice(index, 0, current && idOf(current) === id ? current : row);
    }
    return all;
  }, [rows, kept, idOf, current]);
}
