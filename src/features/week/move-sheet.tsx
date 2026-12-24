"use client";

import { cn } from "cn";
import { ArrowRightLeft } from "lucide-react";
import { useRef, useState } from "react";

import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type { DayMeals, MealRef } from "@/lib/local-db/hooks";
import type { CivilDate } from "@/lib/model/dates";

import {
  dayNumber,
  mealContent,
  moveCellLabel,
  moveHint,
  moveSheetTitle,
  movesOnlyANote,
  shortDayName,
  SLOT_TITLE,
  SLOTS,
} from "./week-text";

type MoveSheetProps = {
  /** The meal to move. */
  meal: MealRef;
  /** The planned period, from today: the slots it may go to. */
  days: DayMeals[];
  today: CivilDate;
  onClose: () => void;
  /** Moves the meal there; the panel stays open if it fails. */
  onMove: (to: MealRef) => Promise<void>;
  /** Where the focus goes once the panel is closed. */
  finalFocus: () => HTMLElement | null;
};

/** Columns of the grid: the day, then its two meals. */
const COLUMNS = "grid grid-cols-[2.5rem_repeat(2,minmax(0,1fr))] gap-2";

/**
 * Chooses where a meal goes (design: `semaine.html?vue=deplacer`): the period
 * in two columns, a day per row. Each slot says beforehand what will happen,
 * so one press is enough: nothing to confirm, « Annuler » follows.
 */
export function MoveSheet({
  meal,
  days,
  today,
  onClose,
  onMove,
  finalFocus,
}: MoveSheetProps) {
  const [failed, setFailed] = useState(false);
  // A second press, while the first is being written, would move the meal on.
  const busy = useRef(false);
  const grid = useRef<HTMLUListElement>(null);

  const day = days.find(({ date }) => date === meal.date);
  const noteOnly = day !== undefined && movesOnlyANote(day, meal.slot);
  const hasDish = day !== undefined && day[meal.slot].length > 0;

  const move = async (to: MealRef) => {
    if (busy.current) return;
    busy.current = true;
    setFailed(false);
    try {
      await onMove(to);
    } catch (error) {
      console.error(error);
      busy.current = false;
      setFailed(true);
    }
  };

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent
        initialFocus={() =>
          grid.current?.querySelector<HTMLElement>("button:not(:disabled)") ??
          true
        }
        finalFocus={finalFocus}
      >
        <SheetHeader closeLabel="Fermer sans déplacer">
          <SheetTitle>
            {moveSheetTitle(meal.date, meal.slot, noteOnly)}
          </SheetTitle>
          <SheetDescription>
            {moveHint(
              noteOnly,
              day !== undefined && day.remarks[meal.slot].length > 0,
            )}
          </SheetDescription>
        </SheetHeader>
        <SheetBody>
          {failed ? (
            <p role="alert" className="mb-1 text-sm text-destructive">
              {noteOnly
                ? "La note n’a pas pu être déplacée. Réessayez."
                : "Le repas n’a pas pu être déplacé. Réessayez."}
            </p>
          ) : null}
          <div
            aria-hidden="true"
            className={cn(
              COLUMNS,
              "py-1 text-xs/4 font-semibold text-muted-foreground [&>span]:pl-2.5",
            )}
          >
            <span />
            {SLOTS.map((slot) => (
              <span key={slot}>{SLOT_TITLE[slot]}</span>
            ))}
          </div>
          <ul
            ref={grid}
            aria-label="Créneaux de la période"
            className="flex flex-col gap-1.5"
          >
            {days.map((item) => (
              <li key={item.date} className={COLUMNS}>
                <span className="self-center text-sm/4.5 font-semibold">
                  {item.date === today ? "Auj." : shortDayName(item.date)}
                  <small className="block text-[0.8125rem] font-normal text-muted-foreground">
                    {dayNumber(item.date)}
                  </small>
                </span>
                {SLOTS.map((slot) => (
                  <MoveCell
                    key={slot}
                    label={moveCellLabel(item, slot, meal, noteOnly)}
                    here={item.date === meal.date && slot === meal.slot}
                    noteOnly={noteOnly}
                    content={mealContent(item, slot)}
                    onPress={() => move({ date: item.date, slot })}
                  />
                ))}
              </li>
            ))}
          </ul>
          {hasDish ? (
            <p className="mt-3 text-sm text-muted-foreground">
              Ce qui est déjà coché dans la liste de courses le reste.
            </p>
          ) : null}
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}

/** A slot the meal may go to; its content keeps to two lines. */
function MoveCell({
  label,
  here,
  noteOnly,
  content,
  onPress,
}: {
  /** Says it all, even what the two lines cut. */
  label: string;
  /** The slot of the meal itself. */
  here: boolean;
  noteOnly: boolean;
  /** What the slot holds, or null when it is free. */
  content: string | null;
  onPress: () => void;
}) {
  const free = !here && content === null;
  return (
    <button
      type="button"
      aria-label={label}
      disabled={here}
      className={cn(
        "flex min-h-13 min-w-0 flex-col justify-center rounded-md border border-input bg-card px-2.5 py-1.5 text-left text-sm/4.5 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
        here
          ? "border-transparent bg-muted"
          : "transition-colors duration-150 hover:bg-accent",
        free && "border-dashed",
      )}
      onClick={onPress}
    >
      {here || free ? null : (
        <span className="flex items-center gap-1 text-xs/4 text-muted-foreground">
          <ArrowRightLeft aria-hidden="true" className="size-3.5 flex-none" />
          Échanger avec
        </span>
      )}
      <span
        className={cn(
          "line-clamp-2 max-w-full wrap-anywhere",
          here ? "text-muted-foreground" : "font-medium",
          free && "text-primary",
        )}
      >
        {here
          ? noteOnly
            ? "La note est ici"
            : "Le repas est ici"
          : (content ?? "Libre")}
      </span>
    </button>
  );
}
