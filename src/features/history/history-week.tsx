"use client";

import { StickyNote } from "lucide-react";
import { Fragment } from "react";

import type {
  HistoryWeek,
  MealItem,
  MealRef,
  MealRemarkEntry,
} from "@/lib/local-db/hooks";
import type { CivilDate } from "@/lib/model/dates";
import type { MealSlot } from "@/lib/model/ids";
import { cn } from "cn";

import {
  FREE_TEXT_MENTION,
  SLOT_TITLE,
  SLOTS,
} from "@/features/week/week-text";

import { RemarkText } from "./history-remark";
import {
  DELETED_DISH_MENTION,
  historyDayLabel,
  historyDayRest,
  weekSubtitle,
  weekTitle,
} from "./history-text";

/** Anchor of the title of a week, which takes the focus once it is loaded. */
export const weekTitleId = (monday: CivilDate) => `semaine-${monday}`;

type HistoryWeekSectionProps = {
  week: HistoryWeek;
  today: CivilDate;
  onOpenMeal: (meal: MealRef) => void;
};

/**
 * A week of the history: its days with a meal or a note, one per line, lunch above
 * dinner on mobile, in two columns from 1024 px. A meal is read, not edited:
 * touching it opens what it held, and how to take it up again.
 */
export function HistoryWeekSection({
  week,
  today,
  onOpenMeal,
}: HistoryWeekSectionProps) {
  const titleId = weekTitleId(week.monday);
  return (
    <section
      aria-labelledby={titleId}
      className="mt-4 overflow-hidden rounded-2xl border border-border bg-card lg:shadow-sm"
    >
      <header className="border-b border-border px-4 py-3 lg:pl-5">
        <h2
          id={titleId}
          tabIndex={-1}
          className="font-display text-lg/6 font-semibold outline-none"
        >
          {weekTitle(week, today)}
        </h2>
        <p className="text-sm text-muted-foreground">{weekSubtitle(week)}</p>
      </header>
      <ul>
        {week.days.map((day) => (
          <li
            key={day.date}
            className="grid grid-cols-[3.75rem_minmax(0,1fr)] border-t border-border py-1 pr-2 pl-4 first:border-t-0 lg:grid-cols-[6rem_minmax(0,1fr)] lg:pl-5"
          >
            <span className="pt-3 text-sm/5 font-semibold">
              {historyDayLabel(day.date)}
              <span className="sr-only">
                {" "}
                {historyDayRest(day.date, today)}
              </span>
            </span>
            <div className="flex min-w-0 flex-col lg:grid lg:grid-cols-2 lg:gap-x-4">
              {SLOTS.map((slot) =>
                day.items[slot].length > 0 || day.remarks[slot].length > 0 ? (
                  <MealButton
                    key={slot}
                    slot={slot}
                    items={day.items[slot]}
                    remarks={day.remarks[slot]}
                    onOpen={() => onOpenMeal({ date: day.date, slot })}
                  />
                ) : (
                  // Keeps dinner in its column on desktop.
                  <span
                    key={slot}
                    aria-hidden="true"
                    className="hidden lg:block"
                  />
                ),
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function MealButton({
  slot,
  items,
  remarks,
  onOpen,
}: {
  slot: MealSlot;
  items: MealItem[];
  remarks: MealRemarkEntry[];
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      className="flex min-h-11 w-full items-baseline gap-2 rounded-md px-2 py-2.5 text-left leading-6 transition-colors duration-150 hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      onClick={onOpen}
    >
      <span className="w-21 flex-none text-xs font-semibold tracking-[0.06em] text-muted-foreground uppercase">
        {SLOT_TITLE[slot]}
      </span>
      {/* Read between the two: « Dîner Poulet rôti ». */}{" "}
      <span className="min-w-0">
        {items.length > 0 ? (
          <MealItems items={items} />
        ) : (
          <span className="text-muted-foreground">Rien de prévu</span>
        )}
        {remarks.map(({ remark }) => (
          <Fragment key={remark.id}>
            {" "}
            <span className="flex items-start gap-2 text-sm/5">
              <RemarkText remark={remark} />
            </span>
          </Fragment>
        ))}
      </span>
    </button>
  );
}

/**
 * The lines of a meal, in a sentence: « Poulet rôti, Gratin dauphinois ». A
 * deleted dish keeps its name; a free text is in italics behind its icon.
 */
export function MealItems({ items }: { items: MealItem[] }) {
  return items.map((item, index) => (
    <Fragment key={item.kind === "dish" ? item.mealDish.id : item.note.id}>
      {index > 0 ? ", " : null}
      {item.kind === "dish" ? (
        <DishName
          name={item.dish.name}
          deleted={item.dish.deletedAt !== null}
        />
      ) : (
        <FreeText label={item.note.label} />
      )}
    </Fragment>
  ));
}

export function DishName({
  name,
  deleted,
}: {
  name: string;
  deleted: boolean;
}) {
  return (
    <>
      {name}
      {deleted ? (
        <>
          {" "}
          <span className="text-sm text-muted-foreground">
            {DELETED_DISH_MENTION}
          </span>
        </>
      ) : null}
    </>
  );
}

export function FreeText({
  label,
  className,
}: {
  label: string;
  className?: string;
}) {
  return (
    <span
      className={cn("inline-flex items-baseline gap-1.5 italic", className)}
    >
      <StickyNote
        aria-hidden="true"
        className="size-4 flex-none self-center text-muted-foreground"
      />
      {label}
      <span className="sr-only"> {FREE_TEXT_MENTION}</span>
    </span>
  );
}
