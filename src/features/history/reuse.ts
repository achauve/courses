/**
 * Taking a past meal up again in a meal of the next seven days: what is
 * added, and what is not. Pure: the screen writes the result.
 */
import type { MealItem } from "@/lib/local-db/hooks";
import { normalizeLabel } from "@/lib/model/labels";

export interface ReusePlan {
  /** Dishes to add: still in the household, not already in the meal. */
  dishIds: string[];
  /** Free texts to add, as written, unless the meal already has them. */
  labels: string[];
  /** Names of the dishes deleted since, which cannot be taken up again. */
  deleted: string[];
}

/** What taking up `source` adds to the meal that holds `target`. */
export function planReuse(source: MealItem[], target: MealItem[]): ReusePlan {
  const plannedDishes = new Set(
    target.flatMap((item) => (item.kind === "dish" ? [item.dish.id] : [])),
  );
  const plannedLabels = new Set(
    target.flatMap((item) =>
      item.kind === "note" ? [normalizeLabel(item.note.label)] : [],
    ),
  );
  const plan: ReusePlan = { dishIds: [], labels: [], deleted: [] };
  for (const item of source) {
    if (item.kind === "dish") {
      if (item.dish.deletedAt !== null) {
        plan.deleted.push(item.dish.name);
      } else if (!plannedDishes.has(item.dish.id)) {
        plannedDishes.add(item.dish.id);
        plan.dishIds.push(item.dish.id);
      }
    } else {
      const key = normalizeLabel(item.note.label);
      if (!plannedLabels.has(key)) {
        plannedLabels.add(key);
        plan.labels.push(item.note.label);
      }
    }
  }
  return plan;
}

/** True when the meal has something that can be taken up again. */
export const canReuse = (source: MealItem[]) =>
  source.some((item) => item.kind === "note" || item.dish.deletedAt === null);
