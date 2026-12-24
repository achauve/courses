"use client";

import { cn } from "cn";
import { ShoppingBasket } from "lucide-react";
import Link from "next/link";
import { useCallback, useRef, useState } from "react";

import { SHOPPING_PATH } from "@/components/app-shell/navigation";
import { PageHeader } from "@/components/app-shell/page-header";
import { Button, buttonVariants } from "@/components/ui/button";
import { BUTTON_DANGER, BUTTON_OUTLINE } from "@/components/ui/styles";
import { UndoToast, type UndoNotice } from "@/components/ui/undo-toast";
import { DishDetail } from "@/features/dishes/dish-detail";
import { DishFormPanel } from "@/features/dishes/dish-form-panel";
import { ToBuyBadge } from "@/features/shopping/to-buy-badge";
import { useLocalStore, useMeals, usePlanLength } from "@/lib/local-db/hooks";
import {
  countPlannedMeals,
  type DayMeals,
  type MealEntry,
  type MealNote,
  type MealRef,
  type MealRemark,
} from "@/lib/local-db/hooks";
import { addDays, type CivilDate } from "@/lib/model/dates";
import type { PlanLength } from "@/lib/model/plan-length";
import { useKeptRows } from "@/lib/use-kept-rows";

import { MealPicker } from "./meal-picker";
import { MoveSheet } from "./move-sheet";
import { PlanLengthControl } from "./plan-length";
import { RemarkSheet } from "./remark-sheet";
import { useToday } from "./use-today";
import { WeekDay, type EditedNote } from "./week-day";
import { WeekStrip } from "./week-strip";
import {
  mealMenuId,
  mealTitle,
  movedMessage,
  noteRemovedMessage,
  periodLabel,
  plannedMealsLabel,
  removedMessage,
  removeFromMealLabel,
  remarkRemovedMessage,
} from "./week-text";

/** The panel opened over the week. */
type Panel =
  /** `meal: null` for a dish opened from another one (a conflict copy). */
  | { kind: "detail"; dishId: string; meal: MealRef | null }
  | { kind: "form"; dishId: string };

/** The panel of the note of a meal: the note as it was when opened. */
type RemarkPanel = {
  meal: MealRef;
  /** Null to write the note of a meal that has none. */
  remark: MealRemark | null;
  /** Identifier of the element it was opened from. */
  openedFrom: string;
};

/**
 * The meals of the planned period, from today: 7 days unless the household
 * chose more (ticket #127). A strip of days and a card per day on mobile, a
 * table from 1024 px. Each day has its two meals, lunch and dinner, planned
 * or not.
 */
export function WeekScreen() {
  const today = useToday();
  // The date of the device is unknown while the page is rendered on the
  // server: the week shows up once the page runs on the device.
  if (today === null) return <PageHeader title="Menus" />;
  return <Week today={today} />;
}

const NO_DAYS: DayMeals[] = [];
const dateOf = (day: DayMeals) => day.date;

function Week({ today }: { today: CivilDate }) {
  const days = useMeals(today);
  const planLength = usePlanLength();
  const store = useLocalStore();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [picker, setPicker] = useState<MealRef | null>(null);
  const [remarkPanel, setRemarkPanel] = useState<RemarkPanel | null>(null);
  /** The meal whose new slot is being chosen. */
  const [moving, setMoving] = useState<MealRef | null>(null);
  const [notice, setNotice] = useState<
    (UndoNotice & { keepFocus?: boolean }) | null
  >(null);
  const noticeCount = useRef(0);

  // The free texts being changed: their day stays, even out of the period
  // once the other phone made it shorter, or past midnight (ticket #190).
  const [editing, setEditing] = useState<readonly EditedNote[]>([]);
  const shownDays = useKeptRows(
    days ?? NO_DAYS,
    editing.map(({ meal }) => meal.date),
    dateOf,
  );

  const closePanel = () => setPanel(null);
  const dismissNotice = useCallback(() => setNotice(null), []);
  const notify = (
    message: string,
    onUndo?: () => void,
    keepFocus?: boolean,
  ) => {
    noticeCount.current += 1;
    setNotice({ id: noticeCount.current, message, onUndo, keepFocus });
  };

  const removeDish = async (meal: MealRef, entry: MealEntry) => {
    setPanel(null);
    try {
      await store.meals.removeDish(meal, entry.dish.id);
    } catch {
      notify("Le plat n’a pas pu être retiré du repas. Réessayez.");
      return;
    }
    notify(removedMessage(entry.dish.name, meal.date, meal.slot), () => {
      store.meals.addDishes(meal, [entry.dish.id]).catch(() => {
        notify("Le plat n’a pas pu être remis dans le repas.");
      });
    });
  };

  const removeNote = async (meal: MealRef, note: MealNote) => {
    try {
      await store.meals.removeNote(note.id);
    } catch {
      notify("Le texte libre n’a pas pu être retiré du repas. Réessayez.");
      return;
    }
    notify(noteRemovedMessage(note.label, meal.date, meal.slot), () => {
      store.meals.restoreNote(note.id).catch(() => {
        notify("Le texte libre n’a pas pu être remis dans le repas.");
      });
    });
  };

  const noteEdited = (edited: EditedNote, label: string | null) => {
    setEditing((current) => current.filter((one) => one !== edited));
    if (label === null) return;
    const { opened } = edited;
    store.meals.renameNote(opened.note.id, label, opened).catch(() => {
      notify("Le texte n’a pas pu être modifié. Réessayez.");
    });
  };

  // Only the panel that wrote: another one may have been opened meanwhile.
  const closeRemark = (panel: RemarkPanel) =>
    setRemarkPanel((open) => (open === panel ? null : open));

  const saveRemark = async (panel: RemarkPanel, label: string) => {
    const { meal, remark } = panel;
    if (remark === null) await store.meals.addRemark(meal, label);
    else await store.meals.changeRemark(remark.id, label);
    closeRemark(panel);
  };

  const removeRemark = async (panel: RemarkPanel) => {
    const { meal, remark } = panel;
    if (remark !== null) {
      await store.meals.removeRemark(remark.id);
      notify(remarkRemovedMessage(meal.date, meal.slot), () => {
        store.meals.restoreRemark(remark.id).catch(() => {
          notify("La note n’a pas pu être remise.");
        });
      });
    }
    closeRemark(panel);
  };

  const moveMeal = async (from: MealRef, to: MealRef) => {
    // What it did, rather than what the panel showed: the other phone may
    // have filled or emptied either slot meanwhile.
    const move = await store.meals.move(from, to);
    setMoving(null);
    if (move === null) {
      notify(
        "Rien à déplacer : ce créneau vient d’être vidé.",
        undefined,
        true,
      );
      return;
    }
    const noteOnly = move.dishes.length + move.notes.length === 0;
    const longPeriod = (days?.length ?? 0) > 7;
    // The focus goes back to the « … » of the first slot.
    notify(
      movedMessage(move, noteOnly, longPeriod),
      () => {
        store.meals.undoMove(move).catch(() => {
          notify("Le déplacement n’a pas pu être annulé.");
        });
      },
      true,
    );
  };

  const choosePlanLength = (length: PlanLength, kept: string | null) => {
    store.settings.setPlanLength(length).then(
      () => {
        if (kept !== null) notify(kept);
      },
      () => notify("La durée n’a pas pu être changée. Réessayez."),
    );
  };

  const description =
    days && planLength !== undefined ? (
      // Phone: the dates, then the length and the count below them.
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="basis-full lg:basis-auto">
          {periodLabel(today, addDays(today, days.length - 1))}
        </span>
        <PlanLengthControl
          today={today}
          length={planLength}
          days={days}
          onChoose={choosePlanLength}
        />
        <span className="lg:before:mr-2 lg:before:content-['·']">
          {plannedMealsLabel(countPlannedMeals(days))}
        </span>
      </p>
    ) : null;

  const detail = panel?.kind === "detail" ? panel : null;
  const detailEntry =
    detail?.meal && days
      ? findEntry(days, detail.meal, detail.dishId)
      : undefined;

  return (
    <>
      <PageHeader
        title="Menus"
        description={description}
        actions={
          <Link
            href={SHOPPING_PATH}
            className={cn(
              buttonVariants({ variant: "outline" }),
              BUTTON_OUTLINE,
            )}
          >
            <ShoppingBasket aria-hidden="true" />
            Liste de courses
            <ToBuyBadge />
          </Link>
        }
      />

      {/* At midnight, the days are read again: a text being changed stays. */}
      {days || shownDays.length > 0 ? (
        <>
          {days ? <WeekStrip days={days} today={today} /> : null}
          <div className="mt-2 flex flex-col gap-3 lg:mt-5 lg:block lg:overflow-hidden lg:rounded-xl lg:border lg:border-border lg:bg-card lg:shadow-sm">
            <div
              aria-hidden="true"
              className="hidden grid-cols-[9.5rem_repeat(2,minmax(0,1fr))] bg-muted text-xs/4 font-semibold tracking-[0.08em] text-muted-foreground uppercase lg:grid [&>span]:px-4 [&>span]:py-2.5"
            >
              <span />
              <span>Déjeuner</span>
              <span>Dîner</span>
            </div>
            {shownDays.map((day) => (
              <WeekDay
                key={day.date}
                day={day}
                today={today}
                onOpenDish={(meal, entry) =>
                  setPanel({ kind: "detail", dishId: entry.dish.id, meal })
                }
                onAddDish={setPicker}
                editing={editing}
                onEditNote={(edited) =>
                  setEditing((current) => [...current, edited])
                }
                onNoteEdited={noteEdited}
                onRemoveNote={removeNote}
                onOpenRemark={(meal, remark, openedFrom) =>
                  setRemarkPanel({ meal, remark, openedFrom })
                }
                onMoveMeal={setMoving}
              />
            ))}
          </div>
        </>
      ) : null}

      {detail ? (
        <DishDetail
          key={detail.dishId}
          dishId={detail.dishId}
          subtitle={
            detail.meal
              ? mealTitle(detail.meal.date, detail.meal.slot)
              : undefined
          }
          actions={
            detail.meal && detailEntry ? (
              <RemoveButton
                label={removeFromMealLabel(detail.meal.slot)}
                onClick={() => removeDish(detail.meal!, detailEntry)}
              />
            ) : null
          }
          onClose={closePanel}
          onEdit={(dishId) => setPanel({ kind: "form", dishId })}
          onOpenDish={(dishId) =>
            setPanel({ kind: "detail", dishId, meal: null })
          }
        />
      ) : null}
      {panel?.kind === "form" ? (
        <DishFormPanel
          key={panel.dishId}
          dishId={panel.dishId}
          onClose={closePanel}
          onOpenDish={(dishId) =>
            setPanel({ kind: "detail", dishId, meal: null })
          }
        />
      ) : null}

      {picker ? (
        <MealPicker
          key={`${picker.date}-${picker.slot}`}
          meal={picker}
          today={today}
          onClose={() => setPicker(null)}
        />
      ) : null}

      {remarkPanel ? (
        <RemarkSheet
          meal={remarkPanel.meal}
          opened={remarkPanel.remark?.label ?? null}
          current={currentRemark(days, remarkPanel)}
          onClose={() => setRemarkPanel(null)}
          onSave={(label) => saveRemark(remarkPanel, label)}
          onRemove={() => removeRemark(remarkPanel)}
          // The note itself is gone once taken out: the « … » always is there.
          finalFocus={() =>
            document.getElementById(remarkPanel.openedFrom) ??
            document.getElementById(
              mealMenuId(remarkPanel.meal.date, remarkPanel.meal.slot),
            )
          }
        />
      ) : null}

      {/* Not for a day gone by, at midnight: it belongs to the history. */}
      {moving && days?.some(({ date }) => date === moving.date) ? (
        <MoveSheet
          meal={moving}
          days={days}
          today={today}
          onClose={() => setMoving(null)}
          onMove={(to) => moveMeal(moving, to)}
          finalFocus={() =>
            document.getElementById(mealMenuId(moving.date, moving.slot))
          }
        />
      ) : null}

      <UndoToast
        notice={notice}
        onDismiss={dismissNotice}
        keepFocus={notice?.keepFocus}
      />
    </>
  );
}

function findEntry(
  days: DayMeals[],
  meal: MealRef,
  dishId: string,
): MealEntry | undefined {
  const day = days.find((item) => item.date === meal.date);
  return day?.[meal.slot].find((entry) => entry.dish.id === dishId);
}

/** The text of the note a panel was opened on, as it is now. */
function currentRemark(
  days: DayMeals[] | undefined,
  { meal, remark }: RemarkPanel,
): string | null {
  const day = days?.find((item) => item.date === meal.date);
  // Out of the period since (midnight went by): nothing to say of it.
  if (day === undefined) return remark?.label ?? null;
  const entries = day.remarks[meal.slot];
  const entry =
    remark === null
      ? entries[0]
      : entries.find((item) => item.remark.id === remark.id);
  return entry?.remark.label ?? null;
}

function RemoveButton({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <Button
      variant="outline"
      className={cn(BUTTON_DANGER, "lg:mr-auto lg:min-w-32")}
      onClick={onClick}
    >
      {label}
    </Button>
  );
}
