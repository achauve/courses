import type { ShoppingLine } from "@/lib/model/shopping-list";

/**
 * The moves of the mode « Ordonner » (ticket #138), on the keys of the lines
 * of one store: the articles to buy, then « Pas urgent ». The taken ones are
 * hidden meanwhile and keep their place.
 */

export type Zone = "toBuy" | "later";

export interface Arrangement {
  toBuy: readonly string[];
  later: readonly string[];
}

type Line = Pick<ShoppingLine, "key" | "labelKey" | "checked" | "notUrgent">;

/** What the mode shows of the lines of a store, in their order. */
export function arrangementOf(lines: readonly Line[]): Arrangement {
  return {
    toBuy: lines
      .filter((line) => !line.checked && !line.notUrgent)
      .map((line) => line.key),
    later: lines
      .filter((line) => !line.checked && line.notUrgent)
      .map((line) => line.key),
  };
}

/** Where a line is: its zone and its index there; null if it is not shown. */
export function placeIn(
  arrangement: Arrangement,
  key: string,
): { zone: Zone; index: number } | null {
  for (const zone of ["toBuy", "later"] as const) {
    const index = arrangement[zone].indexOf(key);
    if (index >= 0) return { zone, index };
  }
  return null;
}

/** The line put at `index` of `zone` (clamped), the others in order. */
export function moveTo(
  arrangement: Arrangement,
  key: string,
  zone: Zone,
  index: number,
): Arrangement {
  const without = {
    toBuy: arrangement.toBuy.filter((item) => item !== key),
    later: arrangement.later.filter((item) => item !== key),
  };
  const target = [...without[zone]];
  target.splice(Math.max(0, Math.min(index, target.length)), 0, key);
  return { ...without, [zone]: target };
}

/**
 * The place a line has in `made`, given to it in `arrangement`, which may have
 * changed since: after the same line as there, or after the closest one above
 * still in this section; first or last if it was. The same arrangement if the
 * line is not in it any more.
 */
export function withMove(
  arrangement: Arrangement,
  { key, made }: { key: string; made: Arrangement },
): Arrangement {
  const place = placeIn(made, key);
  if (place === null || placeIn(arrangement, key) === null) return arrangement;
  const { zone, index } = place;
  const others = arrangement[zone].filter((item) => item !== key);
  if (index > 0 && index === made[zone].length - 1) {
    return moveTo(arrangement, key, zone, others.length);
  }
  const above = made[zone]
    .slice(0, index)
    .findLast((item) => others.includes(item));
  return moveTo(
    arrangement,
    key,
    zone,
    above === undefined ? 0 : others.indexOf(above) + 1,
  );
}

export function sameArrangement(a: Arrangement, b: Arrangement): boolean {
  return sameOrder(a.toBuy, b.toBuy) && sameOrder(a.later, b.later);
}

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((key, index) => key === b[index]);
}

export type Step = "up" | "down" | "first" | "last";

/**
 * One step of the keyboard or of the menu. Under the last article to buy,
 * the line goes « Pas urgent »; above the first article « Pas urgent », it
 * comes back to buy. Home and End go to the first or last place of its
 * section. Null when the line cannot go further.
 */
export function step(
  arrangement: Arrangement,
  key: string,
  move: Step,
): Arrangement | null {
  const place = placeIn(arrangement, key);
  if (place === null) return null;
  const { zone, index } = place;
  const length = arrangement[zone].length;
  switch (move) {
    case "first":
      return index === 0 ? null : moveTo(arrangement, key, zone, 0);
    case "last":
      return index === length - 1
        ? null
        : moveTo(arrangement, key, zone, length - 1);
    case "up":
      if (index > 0) return moveTo(arrangement, key, zone, index - 1);
      return zone === "later"
        ? moveTo(arrangement, key, "toBuy", arrangement.toBuy.length)
        : null;
    case "down":
      if (index < length - 1) return moveTo(arrangement, key, zone, index + 1);
      return zone === "toBuy" ? moveTo(arrangement, key, "later", 0) : null;
  }
}

/**
 * The labels of every line of the store, in the order to write
 * (`placeLines`): the taken lines keep their slots, the others follow the
 * arrangement, the articles to buy first. Shown order and written order are
 * then the same.
 */
export function writtenOrder(
  lines: readonly Line[],
  arrangement: Arrangement,
): string[] {
  const byKey = new Map(lines.map((line) => [line.key, line]));
  const shown = [...arrangement.toBuy, ...arrangement.later];
  let next = 0;
  return lines.map((line) =>
    line.checked ? line.labelKey : byKey.get(shown[next++])!.labelKey,
  );
}

/** The lines whose zone changed, with their new zone. */
export function zoneChanges(
  before: Arrangement,
  after: Arrangement,
): { key: string; notUrgent: boolean }[] {
  return [
    ...after.later
      .filter((key) => before.toBuy.includes(key))
      .map((key) => ({ key, notUrgent: true })),
    ...after.toBuy
      .filter((key) => before.later.includes(key))
      .map((key) => ({ key, notUrgent: false })),
  ];
}
