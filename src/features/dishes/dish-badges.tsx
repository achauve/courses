import { ArrowUp, Copy } from "lucide-react";

import type { DishView } from "@/lib/local-db/queries";
import type { Category } from "@/lib/model/schema";

import { Button } from "@/components/ui/button";
import { BUTTON_OUTLINE } from "@/components/ui/styles";

import { conflictLabel, formatConflictDate } from "./dish-text";

/**
 * A category of a dish. Categories have no color nor pictogram of their own
 * yet (they come with the categories screen): every tag is neutral.
 */
export function CategoryTag({ category }: { category: Category }) {
  return (
    <span className="inline-flex h-6 items-center rounded-full border border-tag-sand-foreground/20 bg-tag-sand px-2 text-xs/none font-semibold whitespace-nowrap text-tag-sand-foreground">
      {category.label}
    </span>
  );
}

export function CategoryTags({ categories }: { categories: Category[] }) {
  return categories.map((category) => (
    <CategoryTag key={category.id} category={category} />
  ));
}

/** Mention of a dish in conflict; nothing for a dish without conflict. */
export function ConflictFlag({ dish }: { dish: DishView }) {
  const label = conflictLabel(dish);
  if (label === null) return null;
  return (
    <span className="inline-flex h-6 items-center gap-1 rounded-full border border-warning/35 bg-warning-soft pr-2 pl-1.5 text-xs/none font-semibold whitespace-nowrap text-warning">
      <Copy aria-hidden="true" className="size-3.5" />
      {label}
    </span>
  );
}

/** Marks a dish whose changes have not reached the server yet. */
export function PendingMark() {
  return (
    <span className="inline-flex text-warning">
      <ArrowUp aria-hidden="true" className="size-4" />
      <span className="sr-only">Modification en attente d’envoi</span>
    </span>
  );
}

type ConflictNoteProps = {
  dish: DishView;
  /** Opens the dish this one is a copy of. */
  onOpenOriginal: (dishId: string) => void;
};

/**
 * Explains a dish in conflict, at the top of its panel: a copy kept apart
 * from its original, or a dish kept although someone deleted it. Sorting the
 * conflict out (use this version, keep both…) comes with synchronisation.
 */
export function ConflictNote({ dish, onOpenOriginal }: ConflictNoteProps) {
  if (dish.conflictKind === null || dish.conflictAt === null) return null;
  const date = formatConflictDate(dish.conflictAt);
  const original = dish.conflictOf;

  return (
    <div
      role="note"
      className="flex items-start gap-2.5 rounded-lg border border-warning/30 bg-warning-soft p-3 text-sm/5"
    >
      <Copy
        aria-hidden="true"
        className="mt-px size-5 flex-none text-warning"
      />
      <div className="min-w-0 flex-1">
        {dish.conflictKind === "edit" ? (
          <p>
            <span className="font-semibold text-warning">
              Version conservée à part.
            </span>{" "}
            Ce plat a été modifié sur deux appareils en même temps, le {date}.
            Rien n’a été écrasé : reportez sur l’autre fiche ce que vous voulez
            garder, puis supprimez celle-ci.
          </p>
        ) : (
          <p>
            <span className="font-semibold text-warning">
              Suppression non appliquée.
            </span>{" "}
            Ce plat a été supprimé sur un appareil et modifié sur un autre, le{" "}
            {date}. Il a été conservé avec ses modifications : supprimez-le de
            nouveau s’il ne doit plus exister.
          </p>
        )}
        {dish.conflictKind === "edit" && original ? (
          <Button
            variant="outline"
            className={`${BUTTON_OUTLINE} mt-2`}
            onClick={() => onOpenOriginal(original)}
          >
            Voir l’autre version
          </Button>
        ) : null}
      </div>
    </div>
  );
}
