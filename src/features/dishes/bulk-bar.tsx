"use client";

import { cn } from "cn";
import { Merge, Trash2, X } from "lucide-react";
import { useId, type ReactNode } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { BUTTON, BUTTON_OUTLINE, ICON_BUTTON } from "@/components/ui/styles";
import type { Category, DishView } from "@/lib/local-db/hooks";
import { COURSE_LABELS, COURSES, type Course } from "@/lib/model/courses";

import { CategoryMark } from "@/features/categories/category-tag";

import { categoryUseNote, selectedCountLabel } from "./bulk-text";
import { mergeRefusal } from "./merge-text";

type BulkBarProps = {
  /** The checked dishes, all shown in the table. */
  dishes: readonly DishView[];
  categories: readonly Category[];
  onClear: () => void;
  onAddCategory: (category: Category) => void;
  onRemoveCategory: (category: Category) => void;
  onSetCourse: (course: Course) => void;
  onMerge: () => void;
  onDelete: () => void;
};

const ITEM =
  "min-h-11 gap-2.5 px-3 font-medium [&_svg]:size-4 [&_svg]:text-muted-foreground";
const NOTE = "ml-auto pl-4 text-xs font-normal text-muted-foreground";

/**
 * The actions on the checked dishes (`.bulkbar`), held at the bottom of the
 * screen while the table scrolls. Each menu says on how many of them each
 * choice already is. « Fusionner » takes one dish, whose other is then chosen,
 * or two.
 */
export function BulkBar({
  dishes,
  categories,
  onClear,
  onAddCategory,
  onRemoveCategory,
  onSetCourse,
  onMerge,
  onDelete,
}: BulkBarProps) {
  const count = dishes.length;
  const uses = new Map<string, number>();
  for (const dish of dishes) {
    for (const category of dish.categories) {
      uses.set(category.id, (uses.get(category.id) ?? 0) + 1);
    }
  }
  const present = categories.filter((category) => uses.has(category.id));
  const label = selectedCountLabel(count);
  const refusal = mergeRefusal(dishes);
  const refusalId = useId();

  return (
    <div
      role="group"
      aria-label={`Actions sur ${count === 1 ? "le plat sélectionné" : `les ${count} plats sélectionnés`}`}
      className="sticky bottom-6 z-8 mx-auto mt-4 flex w-fit max-w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-[calc(var(--radius)+4px)] border border-border bg-popover py-1.5 pr-2 pl-1 shadow-lg"
    >
      <button
        type="button"
        aria-label="Vider la sélection"
        onClick={onClear}
        className={ICON_BUTTON}
      >
        <X aria-hidden="true" />
      </button>
      {/* Announced by the screen: the bar comes and goes. */}
      <p className="mr-2 text-sm font-semibold whitespace-nowrap">{label}</p>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <BulkMenu label="Ajouter une catégorie">
          {categories.length === 0 ? (
            <DropdownMenuItem disabled className={ITEM}>
              Aucune catégorie
            </DropdownMenuItem>
          ) : (
            categories.map((category) => {
              const on = uses.get(category.id) ?? 0;
              return (
                <DropdownMenuItem
                  key={category.id}
                  disabled={on === count}
                  onClick={() => onAddCategory(category)}
                  className={ITEM}
                >
                  <CategoryMark category={category} />
                  {category.label}
                  {on > 0 ? (
                    <span className={NOTE}>
                      {categoryUseNote(on, count, "add")}
                    </span>
                  ) : null}
                </DropdownMenuItem>
              );
            })
          )}
        </BulkMenu>
        <BulkMenu label="Retirer une catégorie">
          {present.length === 0 ? (
            <DropdownMenuItem disabled className={ITEM}>
              {count === 1
                ? "Ce plat n’a aucune catégorie"
                : "Ces plats n’ont aucune catégorie"}
            </DropdownMenuItem>
          ) : (
            present.map((category) => (
              <DropdownMenuItem
                key={category.id}
                onClick={() => onRemoveCategory(category)}
                className={ITEM}
              >
                <CategoryMark category={category} />
                {category.label}
                <span className={NOTE}>
                  {categoryUseNote(uses.get(category.id)!, count, "remove")}
                </span>
              </DropdownMenuItem>
            ))
          )}
        </BulkMenu>
        <BulkMenu label="Définir le type">
          {COURSES.map((course) => {
            const on = dishes.filter((dish) => dish.course === course).length;
            return (
              <DropdownMenuItem
                key={course}
                disabled={on === count}
                onClick={() => onSetCourse(course)}
                className={ITEM}
              >
                {COURSE_LABELS[course]}
                {on > 0 ? (
                  <span className={NOTE}>
                    {categoryUseNote(on, count, "add")}
                  </span>
                ) : null}
              </DropdownMenuItem>
            );
          })}
        </BulkMenu>
        <Button
          variant="outline"
          // Still reached by the keyboard, which says why it does nothing.
          aria-disabled={refusal !== null}
          aria-describedby={refusal === null ? undefined : refusalId}
          title={refusal ?? undefined}
          onClick={refusal === null ? onMerge : undefined}
          className={cn(
            BUTTON_OUTLINE,
            "gap-1.5 px-2.5 aria-disabled:cursor-default aria-disabled:text-muted-foreground aria-disabled:opacity-60 aria-disabled:hover:bg-background xl:px-3 [&_svg:not([class*='size-'])]:size-4",
          )}
        >
          <Merge aria-hidden="true" />
          Fusionner
        </Button>
        {refusal === null ? null : (
          <span id={refusalId} hidden>
            {refusal}
          </span>
        )}
        <Button
          variant="ghost"
          onClick={onDelete}
          className={cn(
            BUTTON,
            "gap-1.5 px-2.5 text-destructive hover:bg-destructive/10 hover:text-destructive xl:px-3 [&_svg:not([class*='size-'])]:size-4",
          )}
        >
          <Trash2 aria-hidden="true" />
          Supprimer
        </Button>
      </div>
    </div>
  );
}

/** A button of the bar and its menu, which opens upwards. */
function BulkMenu({ label, children }: { label: string; children: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          buttonVariants({ variant: "outline" }),
          BUTTON_OUTLINE,
          "px-2.5 data-popup-open:bg-accent xl:px-3",
        )}
      >
        {label}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        sideOffset={8}
        aria-label={label}
        className="w-auto min-w-68 rounded-lg border border-border p-1 shadow-md ring-0"
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
