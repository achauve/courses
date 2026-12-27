/**
 * Merging two dishes that are the same one (ticket #275), and undoing it.
 *
 * The dish given up names the one kept, then is deleted: two writes on one
 * row, however many meals there are. No meal, no ingredient and no state of
 * the shopping list is written: they are read through the dish kept
 * (`src/lib/model/merged-dishes.ts`), and are all still there for « Annuler ».
 */
import type { WriteContext } from "./write";

/** A merge that was done, for its « Annuler ». */
export interface DishMerge {
  /** The dish given up. */
  dishId: string;
  keptId: string;
}

/**
 * Merges a dish into another. Returns `null`, and writes nothing, when one
 * of the two is no longer there: deleted meanwhile, here or on the other
 * device.
 */
export async function mergeDishes(
  tx: WriteContext,
  dishId: string,
  keptId: string,
): Promise<DishMerge | null> {
  if (dishId === keptId) return null;
  const dish = await tx.get("dishes", dishId);
  const kept = await tx.get("dishes", keptId);
  if (!dish || !kept || dish.deletedAt !== null || kept.deletedAt !== null) {
    return null;
  }
  // A dish to sort would come back, or go, with the choice made on its card.
  if (dish.conflictKind !== null || kept.conflictKind !== null) return null;
  await tx.update("dishes", dishId, { mergedInto: keptId });
  await tx.remove("dishes", dishId);
  return { dishId, keptId };
}

/**
 * Brings the dish back, with its meals, its ingredients and what was done on
 * its articles. A dish merged elsewhere since is left as it is; one the other
 * device brought back only forgets the merge.
 */
export async function undoMerge(
  tx: WriteContext,
  { dishId, keptId }: DishMerge,
): Promise<void> {
  const dish = await tx.get("dishes", dishId);
  if (dish === undefined || dish.mergedInto !== keptId) return;
  await tx.update("dishes", dishId, { mergedInto: null, deletedAt: null });
}
