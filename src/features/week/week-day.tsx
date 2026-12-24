"use client";

import { cn } from "cn";
import { Plus } from "lucide-react";

import { ICON_BUTTON } from "@/components/ui/styles";
import { DishTags, hasDishTags } from "@/features/dishes/dish-tags";
import { PendingMark } from "@/features/dishes/dish-badges";
import type {
  DayMeals,
  MealEntry,
  MealItem,
  MealNote,
  MealNoteEntry,
  MealRef,
  MealRemark,
  MealRemarkEntry,
} from "@/lib/local-db/hooks";
import type { CivilDate } from "@/lib/model/dates";
import type { MealSlot } from "@/lib/model/ids";
import { useKeptRows } from "@/lib/use-kept-rows";

import { MealMenu } from "./meal-menu";
import { NoteRow } from "./note-row";
import { RemarkBox } from "./remark-box";
import {
  addDishLabel,
  dayAnchor,
  dayDate,
  dayName,
  mealMenuId,
  movableOf,
  type Movable,
  relativeDayLabel,
  remarkElementId,
  SLOT_TITLE,
  SLOTS,
} from "./week-text";

/** A free text being changed in place. */
export interface EditedNote {
  meal: MealRef;
  /** As it was shown when its field opened. */
  opened: MealNoteEntry;
}

type WeekDayProps = {
  day: DayMeals;
  today: CivilDate;
  onOpenDish: (meal: MealRef, entry: MealEntry) => void;
  /** The « + » of a meal: opens the choice of dishes. */
  onAddDish?: (meal: MealRef) => void;
  onRemoveNote?: (meal: MealRef, note: MealNote) => void;
  /** The free texts being changed in place, of every day. */
  editing: readonly EditedNote[];
  onEditNote: (edited: EditedNote) => void;
  /** Done with one. `label`: the text to keep, or null for none. */
  onNoteEdited: (edited: EditedNote, label: string | null) => void;
  /**
   * Opens the panel of the note of a meal (null: to write one), from the
   * element that takes the focus back.
   */
  onOpenRemark: (
    meal: MealRef,
    remark: MealRemark | null,
    openedFrom: string,
  ) => void;
  /** Opens the choice of where a meal goes (ticket #180). */
  onMoveMeal: (meal: MealRef) => void;
};

/**
 * A day: a card on mobile, a row of the week table from 1024 px, with its two
 * meals always in place, planned or not.
 */
export function WeekDay({ day, today, ...actions }: WeekDayProps) {
  const isToday = day.date === today;
  const relative = relativeDayLabel(day.date, today);
  const titleId = `${dayAnchor(day.date)}-titre`;

  return (
    <section
      id={dayAnchor(day.date)}
      aria-labelledby={titleId}
      data-today={isToday || undefined}
      className={cn(
        "group/day scroll-mt-[calc(5.5rem+env(safe-area-inset-top))] rounded-2xl border border-border bg-card px-4 pt-2 pb-3",
        "lg:grid lg:grid-cols-[9.5rem_minmax(0,1fr)] lg:rounded-none lg:border-0 lg:border-t lg:bg-transparent lg:p-0",
        isToday &&
          "border-today-border bg-today shadow-md lg:bg-today lg:shadow-[inset_4px_0_0_var(--color-primary)]",
      )}
    >
      <header className="flex min-h-11 items-center justify-between gap-2 lg:flex-col lg:items-start lg:justify-start lg:gap-1 lg:py-3 lg:pr-4 lg:pl-5">
        <h2
          id={titleId}
          className={cn(
            "font-display text-xl/7 font-semibold lg:flex lg:flex-col lg:text-xl/6",
            isToday && "text-2xl/8",
          )}
        >
          {dayName(day.date)}{" "}
          <span className="ml-1 font-sans text-sm font-normal whitespace-nowrap text-muted-foreground lg:ml-0 lg:text-sm/5">
            {dayDate(day.date)}
          </span>
        </h2>
        {relative ? (
          <span
            className={cn(
              "inline-flex h-6 items-center rounded-full text-xs/none font-semibold whitespace-nowrap",
              isToday
                ? "bg-primary px-2.5 text-primary-foreground"
                : "text-muted-foreground",
            )}
          >
            {relative}
          </span>
        ) : null}
      </header>
      <div className="lg:grid lg:grid-cols-2">
        {SLOTS.map((slot) => (
          <Meal
            key={slot}
            date={day.date}
            slot={slot}
            items={day.items[slot]}
            remarks={day.remarks[slot]}
            movable={movableOf(day, slot)}
            isToday={isToday}
            {...actions}
          />
        ))}
      </div>
    </section>
  );
}

const itemId = (item: MealItem) =>
  item.kind === "dish" ? item.mealDish.id : item.note.id;

type MealProps = Omit<WeekDayProps, "day" | "today"> & {
  date: CivilDate;
  slot: MealSlot;
  /** Dishes and free texts, in the order they were added. */
  items: MealItem[];
  /** Its note: one, or rarely two (`DayMeals.remarks`). */
  remarks: MealRemarkEntry[];
  /** What it holds that can be moved, if anything. */
  movable: Movable;
  isToday: boolean;
};

function Meal({
  date,
  slot,
  items,
  remarks,
  movable,
  isToday,
  onOpenDish,
  onAddDish,
  onRemoveNote,
  editing,
  onEditNote,
  onNoteEdited,
  onOpenRemark,
  onMoveMeal,
}: MealProps) {
  const meal = { date, slot };
  const edited = editing.filter(
    (one) => one.meal.date === date && one.meal.slot === slot,
  );
  const shown = useKeptRows(
    items,
    edited.map(({ opened }) => opened.note.id),
    itemId,
  );
  const editedNote = (id: string) =>
    edited.find(({ opened }) => opened.note.id === id);
  const empty = shown.length === 0;
  const headingId = `${dayAnchor(date)}-${slot}`;
  const menuId = mealMenuId(date, slot);
  const remark = remarks[0]?.remark ?? null;

  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        "@container border-t border-border",
        isToday && "border-today-border/55",
        "lg:grid lg:grid-cols-[minmax(0,30rem)_auto] lg:items-start lg:justify-start lg:border-t-0 lg:border-l lg:py-2 lg:pr-1.5 lg:pl-4",
      )}
    >
      <div className="-mr-1.5 flex min-h-11 items-center justify-between gap-3 lg:contents">
        <h3
          id={headingId}
          className={cn(
            "text-xs/4 font-semibold tracking-[0.08em] text-muted-foreground uppercase lg:sr-only",
            empty && "flex-[0_0_5.25rem]",
          )}
        >
          {SLOT_TITLE[slot]}
        </h3>
        {empty ? (
          <span className="flex-1 text-sm text-muted-foreground lg:col-start-1 lg:row-start-1 lg:flex lg:min-h-11 lg:items-center">
            Rien de prévu
          </span>
        ) : null}
        <span className="flex flex-none lg:col-start-2 lg:row-start-1">
          <MealMenu
            meal={meal}
            hasRemark={remark !== null}
            movable={movable}
            isToday={isToday}
            onOpenRemark={() => onOpenRemark(meal, remark, menuId)}
            onMove={() => onMoveMeal(meal)}
          />
          <button
            type="button"
            aria-label={addDishLabel(date, slot)}
            className={cn(
              ICON_BUTTON,
              !empty &&
                "text-primary before:bg-today-border/28 hover:before:bg-today-border/55",
            )}
            onClick={onAddDish ? () => onAddDish(meal) : undefined}
          >
            <Plus aria-hidden="true" />
          </button>
        </span>
      </div>
      {empty ? null : (
        <ul className="pb-1 lg:col-start-1 lg:row-start-1 lg:pb-0">
          {shown.map((item) =>
            item.kind === "dish" ? (
              <li key={item.mealDish.id}>
                <DishRow
                  entry={item}
                  isToday={isToday}
                  onOpen={() => onOpenDish(meal, item)}
                />
              </li>
            ) : (
              <li key={item.note.id}>
                <NoteRow
                  note={item.note}
                  slot={slot}
                  pending={item.pending}
                  isToday={isToday}
                  editing={editedNote(item.note.id) !== undefined}
                  onEdit={() => onEditNote({ meal, opened: item })}
                  onEditDone={(label) => {
                    const done = editedNote(item.note.id);
                    if (done) onNoteEdited(done, label);
                  }}
                  onRemove={() => onRemoveNote?.(meal, item.note)}
                />
              </li>
            ),
          )}
        </ul>
      )}
      {remarks.length > 0 ? (
        <div className="lg:col-start-1 lg:row-start-2">
          {remarks.map((entry) => (
            <RemarkBox
              key={entry.remark.id}
              meal={meal}
              entry={entry}
              isToday={isToday}
              onOpen={() =>
                onOpenRemark(
                  meal,
                  entry.remark,
                  remarkElementId(entry.remark.id),
                )
              }
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}

/** A dish of a meal, read like a line of a menu: name ····· categories. */
function DishRow({
  entry,
  isToday,
  onOpen,
}: {
  entry: MealEntry;
  isToday: boolean;
  onOpen: () => void;
}) {
  const { dish, pending } = entry;
  return (
    <button
      type="button"
      className={cn(
        "-mx-2 flex min-h-11 w-[calc(100%+1rem)] flex-wrap items-baseline gap-x-2 gap-y-1 rounded-md px-2 py-2.5 text-left transition-colors duration-150 hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
        isToday && "hover:bg-today-border/35",
      )}
      onClick={onOpen}
    >
      <span className="leading-6 font-medium wrap-anywhere">
        {dish.name}
        {pending ? (
          <span className="ml-1 inline-flex align-[-0.1875rem]">
            <PendingMark />
          </span>
        ) : null}
      </span>
      {hasDishTags(dish) ? (
        <span className="flex min-w-0 flex-auto flex-wrap items-baseline justify-end gap-1 before:mr-1 before:min-w-3 before:flex-[1_1_0.75rem] before:border-b-2 before:border-dotted before:border-muted-foreground/40 before:content-[''] @max-[18rem]:justify-start @max-[18rem]:before:hidden">
          <DishTags dish={dish} />
        </span>
      ) : null}
    </button>
  );
}
