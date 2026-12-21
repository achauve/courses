import { cn } from "cn";
import { ChevronRight } from "lucide-react";

import type { DishView } from "@/lib/local-db/hooks";

import { CategoryTags } from "@/features/categories/category-tag";

import { ConflictFlag, PendingMark } from "./dish-badges";
import { ingredientCountLabel } from "./dish-text";

const COLUMNS =
  "lg:grid lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_9rem] lg:items-center lg:gap-4";

type DishListProps = {
  dishes: DishView[];
  /** Show which dishes still wait to be sent (offline, sync error). */
  showPending: boolean;
  onOpen: (dish: DishView) => void;
};

/**
 * The dishes, one per line: a list in a card on mobile, a three-column table
 * from 1024 px. The whole line opens the dish.
 */
export function DishList({ dishes, showPending, onOpen }: DishListProps) {
  return (
    <ul
      aria-label="Plats"
      className="mt-1 overflow-hidden rounded-xl border border-border bg-card lg:mt-3 lg:shadow-sm"
    >
      <li
        aria-hidden="true"
        className={cn(
          "hidden bg-muted py-2.5 pr-11 pl-4 text-xs/4 font-semibold tracking-[0.08em] text-muted-foreground uppercase",
          COLUMNS,
        )}
      >
        <span>Plat</span>
        <span>Catégories</span>
        <span>Ingrédients</span>
      </li>
      {dishes.map((dish, index) => (
        <li key={dish.id}>
          <button
            type="button"
            onClick={() => onOpen(dish)}
            className={cn(
              "flex min-h-16 w-full items-center gap-3 border-t border-border py-2.5 pr-3 pl-4 text-left transition-colors hover:bg-accent lg:min-h-14",
              index === 0 && "border-t-0 lg:border-t",
              dish.conflictKind !== null &&
                "shadow-[inset_3px_0_0_var(--warning)]",
            )}
          >
            <span
              className={cn(
                "flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1",
                COLUMNS,
              )}
            >
              <span className="flex basis-full flex-wrap items-center gap-x-2 gap-y-1 font-medium">
                {dish.name}
                {showPending && dish.pending ? <PendingMark /> : null}
                <ConflictFlag row={dish} />
              </span>
              <span className="flex flex-wrap gap-1 empty:hidden lg:empty:flex">
                <CategoryTags categories={dish.categories} />
              </span>
              <span className="text-sm text-muted-foreground">
                {dish.conflictKind === "edit" && dish.ingredients.length === 0
                  ? // A copy holds the dish alone: its lines stay on the other.
                    "Le nom seul, sans ses ingrédients"
                  : ingredientCountLabel(dish.ingredients.length)}
              </span>
            </span>
            <ChevronRight
              aria-hidden="true"
              className="size-5 flex-none text-muted-foreground"
            />
          </button>
        </li>
      ))}
    </ul>
  );
}
