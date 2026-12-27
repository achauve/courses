"use client";

import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { BUTTON_OUTLINE } from "@/components/ui/styles";
import {
  useDishes,
  useLocalStore,
  useMealUses,
  useUpcomingMealsOf,
  type DishMerge,
  type DishView,
} from "@/lib/local-db/hooks";
import type { CivilDate } from "@/lib/model/dates";

import { DishSearchField } from "./dish-filters";
import { DishTags, hasDishTags } from "./dish-tags";
import { dishIngredientsLabel, noDishTitle } from "./dish-text";
import {
  keepLabel,
  mealCountLabel,
  MERGE_FAILED,
  MERGE_IMPOSSIBLE,
  mergeConsequences,
  mergedMessage,
  mergePickerTitle,
  mergeTitle,
} from "./merge-text";

const ROW =
  "flex w-full items-center gap-3 text-left transition-colors duration-150 hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none";
const NO_DISHES: readonly string[] = [];

type MergeDishesProps = {
  /** The dish to merge, or both, as the household sees them now. */
  dishes: readonly [DishView] | readonly [DishView, DishView];
  today: CivilDate;
  onClose: () => void;
  /** Once merged, with what to say and what « Annuler » undoes. */
  onMerged: (message: string, merge: DishMerge) => void;
  onFailed: (message: string) => void;
};

/**
 * Merges two dishes that are the same one (ticket #275): the choice of the
 * other dish, unless both are known already, then of the one kept, then a
 * confirmation that says what is given up and how many meals change.
 */
export function MergeDishes({
  dishes: [first, second],
  today,
  onClose,
  onMerged,
  onFailed,
}: MergeDishesProps) {
  const store = useLocalStore();
  const [other, setOther] = useState<DishView | null>(second ?? null);
  // Kept while the dialog closes, so that its text stays.
  const [choice, setChoice] = useState<{
    kept: DishView;
    dish: DishView;
  } | null>(null);
  const [asking, setAsking] = useState(false);
  const merging = useRef(false);

  const uses = useMealUses(today);
  const dishId = choice?.dish.id;
  const upcoming = useUpcomingMealsOf(
    useMemo(() => (dishId === undefined ? NO_DISHES : [dishId]), [dishId]),
    today,
  );
  const mealCount = (dish: DishView) => uses?.get(dish.id)?.count ?? 0;

  const merge = async () => {
    if (choice === null || merging.current) return;
    merging.current = true;
    const { dish, kept } = choice;
    try {
      const done = await store.dishes.merge(dish.id, kept.id, dish);
      if (done === null) onFailed(MERGE_IMPOSSIBLE);
      else onMerged(mergedMessage(dish.name, kept.name), done);
    } catch (error) {
      console.error(error);
      onFailed(MERGE_FAILED);
    }
  };

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {other === null ? (
        <OtherDish dish={first} onChoose={setOther} />
      ) : (
        <SheetContent>
          <SheetHeader closeLabel="Fermer">
            <SheetTitle>Quel plat garder ?</SheetTitle>
            <SheetDescription>
              Le plat gardé reste tel quel. L’autre est supprimé, et ses repas
              passent au plat gardé.
            </SheetDescription>
          </SheetHeader>
          <SheetBody>
            <ul aria-label="Plats à fusionner" className="flex flex-col gap-2">
              {[first, other].map((dish) => (
                <li key={dish.id}>
                  <KeepChoice
                    dish={dish}
                    mealCount={uses === undefined ? null : mealCount(dish)}
                    onChoose={() => {
                      setChoice({
                        kept: dish,
                        dish: dish.id === first.id ? other : first,
                      });
                      setAsking(true);
                    }}
                  />
                </li>
              ))}
            </ul>
          </SheetBody>
          {second === undefined ? (
            <SheetFooter>
              <Button
                variant="outline"
                className={cn(BUTTON_OUTLINE, "flex-1 lg:flex-none")}
                onClick={() => setOther(null)}
              >
                Choisir un autre plat
              </Button>
            </SheetFooter>
          ) : null}

          {choice ? (
            <ConfirmDialog
              // Its counts are read first: they never change under the eyes.
              open={asking && uses !== undefined && upcoming !== undefined}
              onCancel={() => setAsking(false)}
              onConfirm={merge}
              title={mergeTitle(choice.dish.name, choice.kept.name)}
              description={mergeConsequences(choice.dish, choice.kept, {
                total: mealCount(choice.dish),
                upcoming: upcoming?.length ?? 0,
              }).map((sentence) => (
                <span key={sentence} className="mt-2 block first:mt-0">
                  {sentence}
                </span>
              ))}
              confirmLabel="Fusionner"
              destructive
            />
          ) : null}
        </SheetContent>
      )}
    </Sheet>
  );
}

/** The other dishes, to say which one is the same. */
function OtherDish({
  dish,
  onChoose,
}: {
  dish: DishView;
  onChoose: (other: DishView) => void;
}) {
  const [search, setSearch] = useState("");
  const list = useDishes({ search });
  // A dish to sort is not offered: its conflict comes first.
  const others = list?.dishes.filter(
    ({ id, conflictKind }) => id !== dish.id && conflictKind === null,
  );
  return (
    <SheetContent className="h-[calc(100dvh-2.5rem)] lg:h-[min(42rem,calc(100dvh-4rem))]">
      <SheetHeader closeLabel="Fermer">
        <SheetTitle>{mergePickerTitle(dish.name)}</SheetTitle>
        <SheetDescription>
          Choisissez l’autre plat, puis celui des deux que vous gardez.
        </SheetDescription>
      </SheetHeader>
      <div className="flex-none px-4 lg:px-6">
        <DishSearchField value={search} onChange={setSearch} />
      </div>
      <SheetBody className="pt-1">
        {others === undefined ? null : others.length > 0 ? (
          <ul aria-label="Plats" className="-mx-2">
            {others.map((other) => (
              <li key={other.id}>
                <button
                  type="button"
                  onClick={() => onChoose(other)}
                  className={cn(ROW, "min-h-14 rounded-md p-2")}
                >
                  <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 font-medium">
                    {other.name}
                    <DishTags dish={other} />
                    <span className="basis-full text-[0.8125rem]/[1.125rem] font-normal text-muted-foreground">
                      {dishIngredientsLabel(other)}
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
        ) : (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {search.trim() === ""
              ? "Aucun autre plat à fusionner."
              : `${noDishTitle(search.trim(), [], null)}.`}
          </p>
        )}
      </SheetBody>
    </SheetContent>
  );
}

/** One of the two dishes, with what tells it from the other. */
function KeepChoice({
  dish,
  mealCount,
  onChoose,
}: {
  dish: DishView;
  /** `null` while the meals are read. */
  mealCount: number | null;
  onChoose: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onChoose}
      className={cn(ROW, "rounded-xl border border-border bg-card p-3")}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="font-semibold">{keepLabel(dish.name)}</span>
        {hasDishTags(dish) ? (
          <span className="flex flex-wrap gap-1">
            <DishTags dish={dish} />
          </span>
        ) : null}
        <span className="text-sm text-muted-foreground">
          {dish.ingredients.length > 0
            ? dish.ingredients.map(({ label }) => label).join(", ")
            : dishIngredientsLabel(dish)}
        </span>
        <span className="text-sm text-muted-foreground">
          {[
            mealCount === null ? null : mealCountLabel(mealCount),
            dish.recipeUrl === null ? null : "Lien de recette",
          ]
            .filter((part) => part !== null)
            .join(" · ")}
        </span>
      </span>
      <ChevronRight
        aria-hidden="true"
        className="size-5 flex-none text-muted-foreground"
      />
    </button>
  );
}
