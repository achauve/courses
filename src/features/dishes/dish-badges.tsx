import { ArrowUp, Copy } from "lucide-react";

import { Button } from "@/components/ui/button";
import { BUTTON_OUTLINE } from "@/components/ui/styles";
import {
  useMemberNames,
  type ConflictKind,
  type DishView,
} from "@/lib/local-db/hooks";

import { conflictLabel, formatConflictDate } from "./dish-text";

interface ConflictRow {
  conflictKind: ConflictKind | null;
  conflictBy: string | null;
  conflictAt: string | null;
}

/**
 * Mention of a row in conflict (a dish, a category): "Conflit · Camille,
 * 18/12 à 19:42". Nothing for a row without conflict.
 */
export function ConflictFlag({
  row,
  compact = false,
}: {
  row: ConflictRow;
  /** The pictogram alone, its text on hover and for screen readers. */
  compact?: boolean;
}) {
  if (row.conflictKind === null || row.conflictAt === null) return null;
  return <ConflictFlagLabel row={row} compact={compact} />;
}

// Apart, so that only the rows in conflict read the names of the members.
function ConflictFlagLabel({
  row,
  compact,
}: {
  row: ConflictRow;
  compact: boolean;
}) {
  const names = useMemberNames();
  const author = row.conflictBy === null ? undefined : names?.[row.conflictBy];
  const label = conflictLabel(row, { author });
  if (compact) {
    return (
      <span
        title={label ?? undefined}
        className="inline-flex flex-none text-warning"
      >
        <Copy aria-hidden="true" className="size-4" />
        <span className="sr-only">{label}</span>
      </span>
    );
  }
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
