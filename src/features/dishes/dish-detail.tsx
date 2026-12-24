"use client";

import { cn } from "cn";
import { Pencil } from "lucide-react";
import type { ReactNode } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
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
import { useDish } from "@/lib/local-db/hooks";
import { showsCourse } from "@/lib/model/courses";

import { CategoryTags } from "@/features/categories/category-tag";

import { ConflictFlag, ConflictNote } from "./dish-badges";
import { CourseTag } from "./dish-tags";
import { dishIngredientsLabel } from "./dish-text";
import { RecipeLink } from "./recipe-link";

type DishDetailProps = {
  dishId: string;
  onClose: () => void;
  onEdit: (dishId: string) => void;
  /** Opens another dish: the original of a conflict copy. */
  onOpenDish: (dishId: string) => void;
  /** Under the title: the meal the dish was opened from. */
  subtitle?: string;
  /** More buttons in the foot, after « Modifier le plat ». */
  actions?: ReactNode;
};

/** A dish in reading: its categories, its ingredients and their store. */
export function DishDetail({
  dishId,
  onClose,
  onEdit,
  onOpenDish,
  subtitle,
  actions,
}: DishDetailProps) {
  const dish = useDish(dishId);
  // Still reading the local database: nothing to show yet.
  if (dish === undefined) return null;
  // Side by side, the buttons share the width; stacked with the actions, on a
  // phone, `flex-1` would take their height instead (ticket #191).
  const wide = cn(!actions && "flex-1", "lg:min-w-32 lg:flex-none");

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent>
        <SheetHeader closeLabel="Fermer">
          <SheetTitle>{dish?.name ?? "Plat introuvable"}</SheetTitle>
          {subtitle ? <SheetDescription>{subtitle}</SheetDescription> : null}
          {dish?.conflictKind ? (
            <SheetDescription className="mt-1">
              <ConflictFlag row={dish} />
            </SheetDescription>
          ) : null}
        </SheetHeader>
        {dish ? (
          <>
            <SheetBody>
              {dish.conflictKind ? (
                <div className="mb-4">
                  <ConflictNote dish={dish} onOpenOriginal={onOpenDish} />
                </div>
              ) : null}

              {showsCourse(dish.course) ? (
                <p className="flex">
                  <CourseTag course={dish.course} />
                </p>
              ) : null}

              {dish.categories.length > 0 ? (
                <div
                  role="group"
                  aria-label="Catégories"
                  className="flex flex-wrap gap-1"
                >
                  <CategoryTags categories={dish.categories} />
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Aucune catégorie
                </p>
              )}

              <h3 className="mt-4 mb-1 text-xs/4 font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                Ingrédients
              </h3>
              {dish.ingredients.length > 0 ? (
                <ul aria-label="Ingrédients">
                  {dish.ingredients.map((ingredient) => (
                    <li
                      key={ingredient.id}
                      className="flex items-baseline justify-between gap-4 border-t border-border py-2.5 first:border-t-0"
                    >
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        {ingredient.label}
                        <ConflictFlag row={ingredient} />
                      </span>
                      {ingredient.defaultStore ? (
                        <span className="flex-none text-sm text-muted-foreground">
                          {ingredient.defaultStore.label}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="py-2.5 text-sm text-muted-foreground">
                  {dishIngredientsLabel(dish)}
                </p>
              )}
            </SheetBody>
            <SheetFooter
              className={
                actions ? "flex-col lg:flex-row-reverse lg:justify-start" : ""
              }
            >
              <Button
                variant="outline"
                className={cn(BUTTON_OUTLINE, wide)}
                onClick={() => onEdit(dish.id)}
              >
                <Pencil aria-hidden="true" />
                Modifier le plat
              </Button>
              <RecipeLink
                url={dish.recipeUrl}
                className={cn(
                  buttonVariants({ variant: "outline" }),
                  BUTTON_OUTLINE,
                  wide,
                )}
              >
                Voir la recette
              </RecipeLink>
              {actions}
            </SheetFooter>
          </>
        ) : (
          <SheetBody>
            <p className="text-sm text-muted-foreground">
              Ce plat a été supprimé.
            </p>
          </SheetBody>
        )}
      </SheetContent>
    </Sheet>
  );
}
