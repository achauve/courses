import { CATEGORY_COLORS, type CategoryColor } from "./schema";

/**
 * Hue for a new category: the one the fewest live categories use, the first
 * of the palette among equals, so that tags stay apart as long as possible.
 */
export function pickCategoryColor(
  used: Iterable<CategoryColor>,
): CategoryColor {
  const counts = new Map<CategoryColor, number>(
    CATEGORY_COLORS.map((color) => [color, 0]),
  );
  for (const color of used) counts.set(color, (counts.get(color) ?? 0) + 1);
  let best: CategoryColor = CATEGORY_COLORS[0];
  for (const color of CATEGORY_COLORS) {
    if (counts.get(color)! < counts.get(best)!) best = color;
  }
  return best;
}
