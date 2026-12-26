import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import { useId } from "react";

import type { DishView } from "@/lib/local-db/hooks";

import { ConflictFlag, PendingMark } from "./dish-badges";
import { dishIngredientsLabel } from "./dish-text";
import { DishTags, hasDishTags } from "./dish-tags";

const COLUMNS =
  "lg:grid lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_9rem] lg:items-center lg:gap-4";

type DishListProps = {
  dishes: DishView[];
  /** Show which dishes still wait to be sent (offline, sync error). */
  showPending: boolean;
  /** Opens the form of the dish. */
  onOpen: (dish: DishView) => void;
};

/**
 * The dishes, one per line: a list in a card on mobile, a three-column table
 * from 1024 px. The whole line opens the form of the dish.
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
        <DishRow
          key={dish.id}
          dish={dish}
          first={index === 0}
          showPending={showPending}
          onOpen={onOpen}
        />
      ))}
    </ul>
  );
}

type DishRowProps = {
  dish: DishView;
  first: boolean;
  showPending: boolean;
  onOpen: (dish: DishView) => void;
};

/**
 * One dish. Its name says what the gesture does, « Modifier <plat> »; what
 * the line shows besides (marks, categories, ingredients) is its description.
 */
function DishRow({ dish, first, showPending, onOpen }: DishRowProps) {
  const marksId = useId();
  const categoriesId = useId();
  const ingredientsId = useId();
  const pending = showPending && dish.pending;
  const marked = pending || dish.conflictKind !== null;
  return (
    // A row out of sight is not laid out nor painted until it comes near: with
    // hundreds of dishes, that is what held the screen back (ticket #238). It
    // clips what goes past the row: the focus ring is drawn inside.
    <li className="[contain-intrinsic-size:auto_4.625rem] [content-visibility:auto]">
      <button
        type="button"
        onClick={() => onOpen(dish)}
        aria-label={`Modifier ${dish.name}`}
        aria-describedby={[
          marked ? marksId : null,
          hasDishTags(dish) ? categoriesId : null,
          ingredientsId,
        ]
          .filter((id) => id !== null)
          .join(" ")}
        className={cn(
          "flex min-h-16 w-full items-center gap-3 border-t border-border py-2.5 pr-3 pl-4 text-left transition-colors hover:bg-accent focus-visible:-outline-offset-2 lg:min-h-14",
          first && "border-t-0 lg:border-t",
          dish.conflictKind !== null && "shadow-[inset_3px_0_0_var(--warning)]",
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
            {marked ? (
              <span id={marksId} className="contents">
                {pending ? <PendingMark /> : null}
                <ConflictFlag row={dish} />
              </span>
            ) : null}
          </span>
          <span
            id={categoriesId}
            className="flex flex-wrap gap-1 empty:hidden lg:empty:flex"
          >
            <DishTags dish={dish} />
          </span>
          <span id={ingredientsId} className="text-sm text-muted-foreground">
            {dish.conflictKind === "edit" && dish.ingredients.length === 0
              ? // A copy holds the dish alone: its lines stay on the other.
                "Le nom seul, sans ses ingrédients"
              : dishIngredientsLabel(dish)}
          </span>
        </span>
        <ChevronRight
          aria-hidden="true"
          className="size-5 flex-none text-muted-foreground"
        />
      </button>
    </li>
  );
}
