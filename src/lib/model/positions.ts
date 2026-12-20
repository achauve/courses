/**
 * Display order kept in a `position` column (stores, ingredients of a dish).
 *
 * Positions are fractional: moving or inserting a row only writes that row,
 * never its neighbours. Fewer rows written means fewer mutations to send and
 * fewer chances of a sync conflict (ADR 0001, § 6.1).
 */

export interface PositionedItem {
  id: string;
  /** Current position, or null for a new or moved row that needs one. */
  position: number | null;
}

/** Indexes of a longest strictly increasing run of positions, in order. */
function longestIncreasingRun(positions: (number | null)[]): Set<number> {
  const length = positions.map(() => 0);
  const previous = positions.map(() => -1);
  let best = -1;
  positions.forEach((position, index) => {
    if (position === null) return;
    length[index] = 1;
    for (let earlier = 0; earlier < index; earlier++) {
      const candidate = positions[earlier];
      if (
        candidate !== null &&
        candidate < position &&
        length[earlier] + 1 > length[index]
      ) {
        length[index] = length[earlier] + 1;
        previous[index] = earlier;
      }
    }
    if (best === -1 || length[index] > length[best]) best = index;
  });

  const kept = new Set<number>();
  for (let index = best; index !== -1; index = previous[index]) kept.add(index);
  return kept;
}

/**
 * Positions that put `items` in the order given, changing as few of them as
 * possible: the rows that are already in order keep their position, the
 * others are spread evenly between their new neighbours.
 */
export function assignPositions(items: PositionedItem[]): Map<string, number> {
  const kept = longestIncreasingRun(items.map((item) => item.position));
  const result = new Map<string, number>();

  let index = 0;
  let before: number | null = null;
  while (index < items.length) {
    if (kept.has(index)) {
      before = items[index].position as number;
      result.set(items[index].id, before);
      index++;
      continue;
    }
    // A run of rows to place between two rows that keep their position.
    let end = index;
    while (end < items.length && !kept.has(end)) end++;
    const count = end - index;
    const after = end < items.length ? (items[end].position as number) : null;
    for (let offset = 1; offset <= count; offset++) {
      let position: number;
      if (before !== null && after !== null) {
        position = before + ((after - before) * offset) / (count + 1);
      } else if (before !== null) {
        position = before + offset;
      } else if (after !== null) {
        position = after - (count - offset + 1);
      } else {
        position = offset;
      }
      result.set(items[index + offset - 1].id, position);
    }
    index = end;
  }
  return result;
}
