"use client";

import { cn } from "cn";
import { Check, ChevronRight } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { BUTTON_PRIMARY } from "@/components/ui/styles";
import { DishTags, hasDishTags } from "@/features/dishes/dish-tags";
import { mealTitle, SLOTS } from "@/features/week/week-text";
import {
  useLocalStore,
  useMeals,
  type MealItem,
  type MealRef,
  type MealRemarkEntry,
} from "@/lib/local-db/hooks";
import type { CivilDate } from "@/lib/model/dates";

import { RemarkText } from "./history-remark";
import { DishName, FreeText } from "./history-week";
import {
  notReusedMessage,
  reuseButtonLabel,
  reusedMessage,
  reuseSlotLabel,
  targetDayName,
  targetDayPlan,
} from "./history-text";
import { canReuse, planReuse } from "./reuse";

type ReuseSheetProps = {
  /** The past meal, and what it held. */
  meal: MealRef;
  items: MealItem[];
  /** Its note, which stays with it. */
  remarks: MealRemarkEntry[];
  today: CivilDate;
  onClose: () => void;
  onOpenDish: (dishId: string) => void;
  /** Once written: what to say, and where it went. */
  onReused: (message: string, target: MealRef) => void;
  onFailed: (message: string) => void;
};

/**
 * A past meal: its dishes and free texts, each dish opening its card, and
 * how to take the meal up again in a meal of the planned period of the Menus
 * view. Its note is read here, and never taken up: it was about that day
 * (design: `historique.html?vue=reprise`).
 */
export function ReuseSheet({
  meal,
  items,
  remarks,
  today,
  onClose,
  onOpenDish,
  onReused,
  onFailed,
}: ReuseSheetProps) {
  const store = useLocalStore();
  const days = useMeals(today);
  const [target, setTarget] = useState<MealRef | null>(null);
  const [busy, setBusy] = useState(false);
  const reusable = canReuse(items);
  const deleted = planReuse(items, []).deleted;
  const titleId = `reprise-${meal.date}-${meal.slot}`;

  async function reuse(chosen: MealRef) {
    const day = days?.find((item) => item.date === chosen.date);
    const plan = planReuse(items, day?.items[chosen.slot] ?? []);
    setBusy(true);
    try {
      if (plan.dishIds.length > 0) {
        await store.meals.addDishes(chosen, plan.dishIds);
      }
      for (const label of plan.labels) {
        await store.meals.addNote(chosen, label);
      }
    } catch {
      setBusy(false);
      onFailed("Le repas n’a pas pu être repris. Réessayez.");
      return;
    }
    onReused(
      reusedMessage(
        { dishes: plan.dishIds.length, notes: plan.labels.length },
        chosen.date,
        chosen.slot,
      ),
      chosen,
    );
  }

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent>
        <SheetHeader closeLabel="Fermer">
          <SheetTitle>{mealTitle(meal.date, meal.slot)}</SheetTitle>
        </SheetHeader>
        <SheetBody>
          {items.length > 0 ? (
            <ul aria-label="Au menu" className="-mx-2">
              {items.map((item) => (
                <li
                  key={item.kind === "dish" ? item.mealDish.id : item.note.id}
                >
                  <ItemRow item={item} onOpenDish={onOpenDish} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-2.5 leading-6 text-muted-foreground">
              Rien de prévu
            </p>
          )}
          {remarks.map(({ remark }) => (
            <p
              key={remark.id}
              className="mb-1.5 flex w-fit max-w-full items-start gap-2 rounded-md bg-muted p-3 text-sm/5"
            >
              <RemarkText remark={remark} />
            </p>
          ))}

          {reusable ? (
            <>
              <h3
                id={titleId}
                className="mt-4 mb-1 text-xs/4 font-semibold tracking-[0.08em] text-muted-foreground uppercase"
              >
                Reprendre ce repas
              </h3>
              {days ? (
                <ul aria-labelledby={titleId}>
                  {days.map((day) => (
                    <li
                      key={day.date}
                      className="flex min-h-13 items-center gap-2 border-t border-border first:border-t-0"
                    >
                      <span className="min-w-0 flex-1 font-medium">
                        {targetDayName(day.date, today)}
                        <small className="block text-[0.8125rem]/4.5 font-normal text-muted-foreground">
                          {targetDayPlan(day)}
                        </small>
                      </span>
                      <span className="flex flex-none gap-1">
                        {SLOTS.map((slot) => {
                          const pressed =
                            target?.date === day.date && target.slot === slot;
                          return (
                            <Chip
                              key={slot}
                              pressed={pressed}
                              aria-label={reuseSlotLabel(day.date, slot)}
                              onClick={() =>
                                setTarget(
                                  pressed ? null : { date: day.date, slot },
                                )
                              }
                            >
                              {pressed ? <Check aria-hidden="true" /> : null}
                              {slot === "lunch" ? "Déj." : "Dîner"}
                            </Chip>
                          );
                        })}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
              <p className="mt-2 text-sm text-muted-foreground">
                Les plats s’ajoutent à ceux déjà prévus ; un plat déjà présent
                n’est pas ajouté deux fois.
                {remarks.length > 0
                  ? " La note, elle, reste au repas passé."
                  : null}
              </p>
              {deleted.length > 0 ? (
                <p className="mt-2 text-sm text-muted-foreground">
                  {notReusedMessage(deleted)}
                </p>
              ) : null}
            </>
          ) : items.length === 0 ? null : (
            <p className="mt-4 text-sm text-muted-foreground">
              {deleted.length === 1
                ? "Ce plat a été supprimé depuis : ce repas ne peut pas être repris."
                : "Ses plats ont été supprimés depuis : ce repas ne peut pas être repris."}
            </p>
          )}
        </SheetBody>
        {reusable ? (
          <SheetFooter>
            <Button
              className={cn(BUTTON_PRIMARY, "flex-1 lg:flex-none")}
              disabled={target === null || busy}
              onClick={() => (target ? reuse(target) : undefined)}
            >
              {target
                ? reuseButtonLabel(target.date, target.slot)
                : "Choisissez un repas"}
            </Button>
          </SheetFooter>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

/** A line of the past meal: a dish opens its card; the rest is read only. */
function ItemRow({
  item,
  onOpenDish,
}: {
  item: MealItem;
  onOpenDish: (dishId: string) => void;
}) {
  const line =
    "flex min-h-11 items-center gap-2 rounded-md px-2 py-2.5 leading-6";
  if (item.kind === "note") {
    return (
      <span className={line}>
        <FreeText label={item.note.label} />
      </span>
    );
  }
  const { dish } = item;
  if (dish.deletedAt !== null) {
    return (
      <span className={line}>
        <span>
          <DishName name={dish.name} deleted />
        </span>
      </span>
    );
  }
  return (
    <button
      type="button"
      className={cn(
        line,
        "w-full text-left transition-colors duration-150 hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
      )}
      onClick={() => onOpenDish(dish.id)}
    >
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="font-medium">{dish.name}</span>
        {hasDishTags(dish) ? (
          <span className="flex flex-wrap gap-1">
            <DishTags dish={dish} />
          </span>
        ) : null}
      </span>
      <ChevronRight
        aria-hidden="true"
        className="size-5 flex-none text-muted-foreground"
      />
    </button>
  );
}
