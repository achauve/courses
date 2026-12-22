"use client";

import { cn } from "cn";
import { CalendarRange, Check, ChevronDown } from "lucide-react";
import { useId, useState } from "react";

import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { countPlannedMeals, type DayMeals } from "@/lib/local-db/hooks";
import type { CivilDate } from "@/lib/model/dates";
import {
  DEFAULT_PLAN_LENGTH,
  PLAN_LENGTHS,
  type PlanLength,
} from "@/lib/model/plan-length";

import {
  keptMealsLabel,
  planEndLabel,
  planLengthButtonLabel,
  planLengthLabel,
} from "./week-text";

/**
 * The length of the planned period (ticket #127), next to its dates: a
 * discreet « 7 jours », a pill of the accent colour when longer, so that a
 * longer period does not go unnoticed. It opens the choice, for every device of the household.
 */
export function PlanLengthControl({
  today,
  length,
  days,
  onChoose,
}: {
  today: CivilDate;
  length: PlanLength;
  /** The days shown now: what a shorter period leaves out of sight. */
  days: DayMeals[];
  /** `kept`: the message to give when meals leave the period, else null. */
  onChoose: (length: PlanLength, kept: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const longer = length !== DEFAULT_PLAN_LENGTH;
  const keptOf = (choice: PlanLength) => {
    const count =
      choice < days.length ? countPlannedMeals(days.slice(choice)) : 0;
    return count === 0 ? null : keptMealsLabel(count, today, choice);
  };

  return (
    <>
      <button
        type="button"
        aria-label={planLengthButtonLabel(length)}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className={cn(
          // 32 px drawn, 44 px to touch.
          "relative -my-1 inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-sm whitespace-nowrap after:absolute after:-inset-1.5 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none [&_svg]:size-4",
          longer
            ? "bg-primary font-semibold text-primary-foreground hover:bg-primary/90"
            : // Its text lines up with the dates above it on a phone.
              "-ml-2.5 text-muted-foreground hover:bg-accent hover:text-foreground lg:ml-0",
        )}
      >
        {planLengthLabel(length)}
        <ChevronDown aria-hidden="true" />
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent>
          <SheetHeader closeLabel="Fermer">
            <SheetTitle id={titleId}>Durée prévue</SheetTitle>
            <SheetDescription>
              Les menus et la liste de courses couvrent ces jours à partir
              d’aujourd’hui, sur tous les appareils du foyer.
            </SheetDescription>
          </SheetHeader>
          <SheetBody>
            <div role="radiogroup" aria-labelledby={titleId} className="-mx-3">
              {PLAN_LENGTHS.map((choice) => (
                <PlanLengthOption
                  key={choice}
                  choice={choice}
                  checked={choice === length}
                  end={planEndLabel(today, choice)}
                  kept={keptOf(choice)}
                  onSelect={() => {
                    setOpen(false);
                    if (choice !== length) onChoose(choice, keptOf(choice));
                  }}
                />
              ))}
            </div>
          </SheetBody>
        </SheetContent>
      </Sheet>
    </>
  );
}

function PlanLengthOption({
  choice,
  checked,
  end,
  kept,
  onSelect,
}: {
  choice: PlanLength;
  checked: boolean;
  end: string;
  kept: string | null;
  onSelect: () => void;
}) {
  const keptId = useId();
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      aria-describedby={kept === null ? undefined : keptId}
      onClick={onSelect}
      className="flex min-h-11 w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm font-medium hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none aria-checked:font-semibold [&_svg]:size-5 [&_svg]:flex-none [&_svg]:text-muted-foreground"
    >
      <CalendarRange aria-hidden="true" />
      <span className="min-w-0 flex-1">
        {planLengthLabel(choice)}
        <span className="ml-2 font-normal text-muted-foreground">{end}</span>
        {kept === null ? null : (
          <span
            id={keptId}
            className="block text-sm font-normal text-muted-foreground"
          >
            {kept}
          </span>
        )}
      </span>
      {checked ? <Check aria-hidden="true" className="text-primary!" /> : null}
    </button>
  );
}
